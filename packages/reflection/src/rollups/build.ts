import { StorageAdapter } from '@hecate/storage';
import { generateUlid } from '@hecate/core';
import { AiProvider } from '@hecate/ai';
import { Rollup } from '../types';
import { EligibilityChecker } from '../signals/eligibility';
import { plainText } from '../text/tokens';
import { buildCorpus, keyPhrases } from '../text/keyphrases';
import { topRanked } from '../text/textrank';
import { detectAction } from '../text/actions';
import { excerptOf, loadCheckboxNodeIds } from '../candidates/actionItems';

/** Most recently edited notes read for one summary. */
const WINDOW_NOTE_CAP = 400;
/** Notes used to learn which words are common across the workspace. */
const CORPUS_NOTE_CAP = 3000;
const MAX_TOPICS = 8;
const MAX_THEMES = 5;
const MAX_HIGHLIGHTS = 3;

/** What the notes of a time window say, before it is put into words. */
export interface RollupDigest {
  noteCount: number;
  /** Key phrases: frequent in the window, rare in the workspace. */
  themes: string[];
  /** Excerpts of the notes most central to the window (TextRank). */
  highlights: string[];
  tasksCompleted: number;
  openActionItems: number;
  /** Tag names in use plus key phrases, at most eight. */
  topics: string[];
}

function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function joinList(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** Local midnight of the Monday that starts the week containing `now`, and the week's last millisecond. */
export function weekBounds(now: number): { startAt: number; endAt: number } {
  const d = new Date(now);
  const sinceMonday = (d.getDay() + 6) % 7;
  const startAt = new Date(d.getFullYear(), d.getMonth(), d.getDate() - sinceMonday).getTime();
  const endAt = new Date(d.getFullYear(), d.getMonth(), d.getDate() - sinceMonday + 7).getTime() - 1;
  return { startAt, endAt };
}

function isMondayMidnight(timestamp: number): boolean {
  const d = new Date(timestamp);
  return d.getDay() === 1 && d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0 && d.getMilliseconds() === 0;
}

/** Puts a digest into plain sentences. Deterministic. */
export function composeRollupText(digest: RollupDigest, period: 'day' | 'week'): string {
  const when = period === 'day' ? 'today' : 'this week';
  const When = period === 'day' ? 'Today' : 'This week';

  if (digest.noteCount === 0) {
    return digest.tasksCompleted > 0
      ? `${When} you completed ${plural(digest.tasksCompleted, 'task')}; no notes were captured or edited.`
      : `No notes captured or edited ${when} yet.`;
  }

  const sentences: string[] = [];
  const about = digest.themes.length > 0 ? `, mostly about ${joinList(digest.themes.slice(0, 4))}` : '';
  sentences.push(`${When} you worked on ${plural(digest.noteCount, 'note')}${about}.`);

  if (digest.highlights.length > 0) {
    const quoted = digest.highlights.map((h) => `“${h}”`).join('; ');
    sentences.push(`${digest.highlights.length === 1 ? 'Highlight' : 'Highlights'}: ${quoted}.`);
  }

  const counts: string[] = [];
  if (digest.tasksCompleted > 0) counts.push(`${plural(digest.tasksCompleted, 'task')} completed`);
  if (digest.openActionItems > 0) {
    counts.push(`${plural(digest.openActionItems, 'possible to-do')} spotted in your notes`);
  }
  if (counts.length > 0) {
    const line = counts.join(' and ');
    sentences.push(`${line.charAt(0).toUpperCase()}${line.slice(1)}.`);
  }
  return sentences.join(' ');
}

/**
 * Summaries of what the notes of a day or week say. Extractive and
 * deterministic: key phrases (TF-IDF) for themes, TextRank for highlights.
 * The weekly summary may be reworded by an AI provider when one is given.
 */
export class RollupBuilder {
  private legacyWeeksCleaned = false;
  /**
   * Optional source of themes grouped by meaning (an on-device model). When
   * it is unset, fails, or finds nothing, themes are key phrases as before.
   */
  themeFinder?: (startAt: number, endAt: number) => Promise<string[] | null>;

  constructor(private adapter: StorageAdapter) {}

  /** Reads the eligible notes of a window and works out what they are about. */
  async digest(startAt: number, endAt: number): Promise<RollupDigest> {
    const eligibility = new EligibilityChecker(this.adapter);
    await eligibility.refresh();

    // Tasks the engine created itself only repeat what a note already says
    const engineTasks = new Set(
      (
        await this.adapter.query<{ saved_node_id: string }>(
          'SELECT saved_node_id FROM reflection WHERE saved_node_id IS NOT NULL'
        )
      ).map((r) => r.saved_node_id)
    );

    const windowRows = await this.adapter.query<{ id: string; content: string; done_at: number | null }>(
      `SELECT id, content, done_at FROM node
       WHERE kind = 'content' AND deleted_at IS NULL AND content != ''
         AND updated_at >= ? AND updated_at <= ?
       ORDER BY updated_at DESC, id ASC
       LIMIT ?`,
      [startAt, endAt, WINDOW_NOTE_CAP]
    );
    const notes = windowRows
      .filter((r) => !engineTasks.has(r.id) && eligibility.isEligible(r.id))
      .map((r) => ({ id: r.id, content: r.content, done: r.done_at !== null, text: plainText(r.content || '') }))
      .filter((n) => /[a-z]/i.test(n.text));
    const texts = notes.map((n) => n.text);

    const doneRows = await this.adapter.query<{ id: string }>(
      'SELECT id FROM node WHERE deleted_at IS NULL AND done_at >= ? AND done_at <= ?',
      [startAt, endAt]
    );
    const tasksCompleted = doneRows.filter((r) => eligibility.isEligible(r.id)).length;

    if (notes.length === 0) {
      return { noteCount: 0, themes: [], highlights: [], tasksCompleted, openActionItems: 0, topics: [] };
    }

    // Document frequencies come from the workspace as a whole
    const corpusRows = await this.adapter.query<{ id: string; content: string }>(
      `SELECT id, content FROM node
       WHERE kind = 'content' AND deleted_at IS NULL AND content != ''
       ORDER BY updated_at DESC, id ASC
       LIMIT ?`,
      [CORPUS_NOTE_CAP]
    );
    const corpus = buildCorpus(
      corpusRows.filter((r) => !engineTasks.has(r.id) && eligibility.isEligible(r.id)).map((r) => plainText(r.content || ''))
    );

    const byMeaning = (await this.themeFinder?.(startAt, endAt).catch(() => null)) ?? [];
    const themes =
      byMeaning.length > 0 ? byMeaning.slice(0, MAX_THEMES) : keyPhrases(texts, corpus, MAX_THEMES).map((p) => p.phrase);
    const highlights = topRanked(texts, MAX_HIGHLIGHTS).map((i) => excerptOf(texts[i], 120));

    const alreadyTasks = await loadCheckboxNodeIds(this.adapter);
    const openActionItems = notes.filter(
      (n) => !n.done && !alreadyTasks.has(n.id) && detectAction(n.content) !== null
    ).length;

    // Tags on the window's notes, most used first
    const ids = notes.map((n) => n.id);
    const tagRows = await this.adapter.query<{ content: string }>(
      `SELECT t.content FROM node_tag nt
       JOIN node t ON t.id = nt.tag_def_id
       WHERE t.deleted_at IS NULL AND nt.node_id IN (${ids.map(() => '?').join(',')})`,
      ids
    );
    const tagUse = new Map<string, number>();
    for (const t of tagRows) {
      const name = (t.content || '').trim();
      if (name) tagUse.set(name, (tagUse.get(name) || 0) + 1);
    }
    const tagNames = [...tagUse.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name]) => name);

    const topics: string[] = [];
    const seen = new Set<string>();
    for (const topic of [...tagNames.slice(0, MAX_TOPICS - Math.min(themes.length, 4)), ...themes, ...tagNames]) {
      const key = topic.toLowerCase();
      if (seen.has(key) || topics.length >= MAX_TOPICS) continue;
      seen.add(key);
      topics.push(topic);
    }

    return { noteCount: notes.length, themes, highlights, tasksCompleted, openActionItems, topics };
  }

  private toRollup(r: any): Rollup {
    return {
      id: r.id,
      period: r.period,
      start_at: Number(r.start_at),
      end_at: Number(r.end_at),
      text: r.text,
      topics: r.topics ? JSON.parse(r.topics) : [],
      node_count: Number(r.node_count),
      source: r.source,
      input_hash: r.input_hash || undefined,
      created_at: Number(r.created_at),
    };
  }

  /** The stored row of a period start; extra rows left behind by older versions are removed. */
  private async existingRow(period: 'day' | 'week', startAt: number): Promise<any | undefined> {
    const rows = await this.adapter.query<any>(
      'SELECT * FROM rollup WHERE period = ? AND start_at = ? ORDER BY created_at DESC, id DESC',
      [period, startAt]
    );
    for (const extra of rows.slice(1)) {
      await this.adapter.execute('DELETE FROM rollup WHERE id = ?', [extra.id]);
    }
    return rows[0];
  }

  private async save(
    existing: any | undefined,
    rollup: Omit<Rollup, 'id' | 'created_at'>,
    now: number
  ): Promise<Rollup> {
    const id = existing?.id || generateUlid();
    if (existing) {
      await this.adapter.execute(
        `UPDATE rollup SET end_at = ?, text = ?, topics = ?, node_count = ?, source = ?, input_hash = ?, created_at = ?
         WHERE id = ?`,
        [rollup.end_at, rollup.text, JSON.stringify(rollup.topics), rollup.node_count, rollup.source, rollup.input_hash, now, id]
      );
    } else {
      await this.adapter.execute(
        `INSERT INTO rollup (id, period, start_at, end_at, text, topics, node_count, source, input_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          rollup.period,
          rollup.start_at,
          rollup.end_at,
          rollup.text,
          JSON.stringify(rollup.topics),
          rollup.node_count,
          rollup.source,
          rollup.input_hash,
          now,
        ]
      );
    }
    return { ...rollup, id, created_at: now };
  }

  async buildDailyRollup(now: number = Date.now()): Promise<Rollup> {
    const d = new Date(now);
    const startAt = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const endAt = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime() - 1;

    const digest = await this.digest(startAt, endAt);
    const text = composeRollupText(digest, 'day');
    const inputHash = `day:${startAt}:${fnv1a(JSON.stringify([text, digest.topics, digest.noteCount]))}`;

    const existing = await this.existingRow('day', startAt);
    if (existing && existing.input_hash === inputHash) return this.toRollup(existing);

    return this.save(
      existing,
      {
        period: 'day',
        start_at: startAt,
        end_at: endAt,
        text,
        topics: digest.topics,
        node_count: digest.noteCount,
        source: 'extractive',
        input_hash: inputHash,
      },
      now
    );
  }

  /**
   * Older versions wrote a new rolling seven-day row on every call
   * (`week:<now - 7 days>`). Those rows are not aligned to a Monday.
   */
  private async removeLegacyWeeklyRows(): Promise<void> {
    if (this.legacyWeeksCleaned) return;
    this.legacyWeeksCleaned = true;
    const rows = await this.adapter.query<{ id: string; input_hash: string | null }>(
      "SELECT id, input_hash FROM rollup WHERE period = 'week' AND input_hash LIKE 'week:%'"
    );
    for (const r of rows) {
      const m = /^week:(\d+)/.exec(r.input_hash || '');
      if (m && !isMondayMidnight(Number(m[1]))) {
        await this.adapter.execute('DELETE FROM rollup WHERE id = ?', [r.id]);
      }
    }
  }

  /**
   * The summary of the current Monday-to-Sunday week (local time). One row
   * per week, rewritten only when the notes changed. Without a provider
   * the text is fully deterministic.
   */
  async buildWeeklyRollup(provider?: AiProvider, now: number = Date.now()): Promise<Rollup> {
    await this.removeLegacyWeeklyRows();
    const { startAt, endAt } = weekBounds(now);

    const digest = await this.digest(startAt, endAt);
    const extractive = composeRollupText(digest, 'week');
    const inputHash = `week:${startAt}:${fnv1a(JSON.stringify([extractive, digest.topics, digest.noteCount]))}`;

    const existing = await this.existingRow('week', startAt);
    const wantLlm = Boolean(provider) && digest.noteCount > 0;
    if (existing && existing.input_hash === inputHash && (existing.source === 'llm') === wantLlm) {
      return this.toRollup(existing);
    }

    let text = extractive;
    let source: 'extractive' | 'llm' = 'extractive';
    if (provider && wantLlm) {
      try {
        const facts = [
          `${digest.noteCount} notes touched`,
          `${digest.tasksCompleted} tasks completed`,
          `${digest.openActionItems} open to-dos found in notes`,
          `themes: ${digest.themes.join(', ') || 'none'}`,
          `highlights: ${digest.highlights.map((h) => `"${h}"`).join(' | ') || 'none'}`,
        ].join('; ');
        const generated = await provider.complete({
          system: 'You summarize personal knowledge progress warmly and concisely. Use only the facts given.',
          user: `Write a short weekly summary (2-3 sentences, max 70 words) of what these notes were about. Facts: ${facts}. Return plain text only.`,
          maxTokens: 140,
        });
        if (generated?.trim()) {
          text = generated.trim();
          source = 'llm';
        }
      } catch {}
    }

    return this.save(
      existing,
      {
        period: 'week',
        start_at: startAt,
        end_at: endAt,
        text,
        topics: digest.topics,
        node_count: digest.noteCount,
        source,
        input_hash: inputHash,
      },
      now
    );
  }

  async getRollups(period: 'day' | 'week' | 'month'): Promise<Rollup[]> {
    const rows = await this.adapter.query<any>(
      'SELECT * FROM rollup WHERE period = ? ORDER BY start_at DESC LIMIT 30',
      [period]
    );
    return rows.map((r) => this.toRollup(r));
  }
}
