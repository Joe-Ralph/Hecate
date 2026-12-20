import { StorageAdapter } from '@hecate/storage';
import { EligibilityChecker } from '../signals/eligibility';
import { plainText, words } from '../text/tokens';
import { buildCorpus, keyPhrases } from '../text/keyphrases';
import { detectAction } from '../text/actions';
import { loadCheckboxNodeIds } from '../candidates/actionItems';

/**
 * The weekly review: what happened Monday to Sunday, read from notes and
 * tasks only. Plain code, no model, so every number and sentence can be
 * traced to the notes and days it came from. No health data.
 */

const DAY = 24 * 60 * 60 * 1000;
/** A pattern has to repeat on this many different days before it is shown. */
export const MIN_PATTERN_DAYS = 3;
/** An open task untouched this long counts as left open. */
const LEFT_OPEN_AFTER = 3 * DAY;
/** Open tasks older than this are not brought up again. */
const LEFT_OPEN_LOOKBACK = 28 * DAY;
/** Meta key on the note that "Mark week reviewed" saves; it and its children are left out. */
export const WEEKLY_REVIEW_META = 'weeklyReview';
const NOT_A_SAVED_REVIEW = `(n.meta IS NULL OR n.meta NOT LIKE '%"${WEEKLY_REVIEW_META}"%')
  AND (p.meta IS NULL OR p.meta NOT LIKE '%"${WEEKLY_REVIEW_META}"%')
  AND (g.meta IS NULL OR g.meta NOT LIKE '%"${WEEKLY_REVIEW_META}"%')`;
const WITH_PARENTS = 'FROM node n LEFT JOIN node p ON p.id = n.parent_id LEFT JOIN node g ON g.id = p.parent_id';

export interface WeekItem {
  nodeId: string;
  /** Stored content, with [[node:…]] links left for the app to resolve. */
  content: string;
  isTask: boolean;
  done: boolean;
  /** Days (YYYY-MM-DD) of this week the note was written or finished. */
  days: string[];
  /** Day it was written, when that falls in this week. */
  writtenIso: string | null;
  /** Day it was finished, when that falls in this week. */
  doneIso: string | null;
}

export interface WeekDay {
  iso: string;
  written: number;
  finished: number;
  /** Up to two notes that say what the day was about, finished tasks first. */
  items: WeekItem[];
}

export interface WeekSection {
  /** Tag name, or "Tasks" / "Notes" for the rest. */
  title: string;
  tag: string | null;
  items: WeekItem[];
  more: number;
}

export type WeekPattern =
  | { kind: 'left_open'; nodeId: string; content: string; sinceIso: string }
  | { kind: 'not_a_task'; nodeId: string; content: string; dayIso: string }
  | { kind: 'keeps_coming_up'; phrase: string; days: string[]; nodeIds: string[] };

export interface WeeklyReview {
  /** Local midnight of the Monday. */
  startAt: number;
  endAt: number;
  /** ISO 8601 week number. */
  week: number;
  year: number;
  days: WeekDay[];
  metrics: { written: number; finished: number; stillOpen: number; activeDays: number; mainTag: string | null };
  /** One sentence: how the week went, worked out from the numbers. */
  line: string;
  sections: WeekSection[];
  patterns: WeekPattern[];
  /** Open tasks worth taking into next week. */
  carry: WeekItem[];
}

export function isoDay(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Local midnight of the Monday of the week holding `ms`. */
export function mondayOf(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)).getTime();
}

/** ISO 8601 week number and its year. */
export function isoWeek(ms: number): { week: number; year: number } {
  const d = new Date(ms);
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = (t.getUTCDay() + 6) % 7;
  t.setUTCDate(t.getUTCDate() - dayNum + 3);
  const year = t.getUTCFullYear();
  const firstThursday = new Date(Date.UTC(year, 0, 4));
  const week = 1 + Math.round(((t.getTime() - firstThursday.getTime()) / DAY - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
  return { week, year };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** How the week went, in one sentence, from the counts alone. */
export function weekLine(m: WeeklyReview['metrics']): string {
  const about = m.mainTag ? `, mostly on #${m.mainTag}` : '';
  if (m.written === 0 && m.finished === 0) return 'A quiet week: nothing was written or finished.';
  const total = m.finished + m.stillOpen;
  if (total === 0) {
    return `A week for notes: you wrote ${plural(m.written, 'note')} on ${plural(m.activeDays, 'day')}${about}.`;
  }
  const ratio = m.finished / total;
  const counts = `you finished ${m.finished} of ${plural(total, 'task')}`;
  if (ratio >= 0.7) return `A strong week for getting things done: ${counts}${about}.`;
  if (ratio < 0.4 && m.stillOpen >= 3) return `A week with more started than finished: ${counts}${about}.`;
  return `A mixed week: ${counts}${about}.`;
}

interface Row {
  id: string;
  content: string;
  created_at: number;
  updated_at: number;
  done_at: number | null;
}

export async function buildWeeklyReview(
  adapter: StorageAdapter,
  weekStart: number,
  now: number = Date.now()
): Promise<WeeklyReview> {
  const startAt = mondayOf(weekStart);
  const end = new Date(startAt);
  const endAt = new Date(end.getFullYear(), end.getMonth(), end.getDate() + 7).getTime() - 1;
  const horizon = Math.min(endAt, now);

  const eligibility = new EligibilityChecker(adapter);
  await eligibility.refresh();
  const engineTasks = new Set(
    (
      await adapter.query<{ saved_node_id: string }>(
        'SELECT saved_node_id FROM reflection WHERE saved_node_id IS NOT NULL'
      )
    ).map((r) => r.saved_node_id)
  );
  const taskIds = await loadCheckboxNodeIds(adapter);
  const keep = (r: Row) => eligibility.isEligible(r.id) && /[a-z0-9]/i.test(plainText(r.content || ''));

  const rows = (
    await adapter.query<Row>(
      `SELECT n.id, n.content, n.created_at, n.updated_at, n.done_at ${WITH_PARENTS}
       WHERE n.kind = 'content' AND n.deleted_at IS NULL AND n.content != ''
         AND ((n.created_at BETWEEN ? AND ?) OR (n.done_at BETWEEN ? AND ?))
         AND ${NOT_A_SAVED_REVIEW}
       ORDER BY n.created_at ASC, n.id ASC`,
      [startAt, endAt, startAt, endAt]
    )
  )
    .map((r) => ({ ...r, created_at: Number(r.created_at), updated_at: Number(r.updated_at), done_at: r.done_at == null ? null : Number(r.done_at) }))
    .filter(keep);

  const inWeek = (ms: number | null) => ms != null && ms >= startAt && ms <= endAt;
  const toItem = (r: Row): WeekItem => {
    const days = new Set<string>();
    if (inWeek(r.created_at)) days.add(isoDay(r.created_at));
    if (inWeek(r.done_at)) days.add(isoDay(r.done_at!));
    return {
      nodeId: r.id,
      content: r.content,
      isTask: taskIds.has(r.id) || r.done_at != null,
      done: r.done_at != null,
      days: [...days].sort(),
      writtenIso: inWeek(r.created_at) ? isoDay(r.created_at) : null,
      doneIso: inWeek(r.done_at) ? isoDay(r.done_at!) : null,
    };
  };
  const items = rows.map(toItem);
  const byId = new Map(items.map((i) => [i.nodeId, i]));

  // Days, Monday to Sunday
  const days: WeekDay[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(startAt);
    const iso = isoDay(new Date(d.getFullYear(), d.getMonth(), d.getDate() + i).getTime());
    const written = rows.filter((r) => inWeek(r.created_at) && isoDay(r.created_at) === iso);
    const finished = rows.filter((r) => inWeek(r.done_at) && isoDay(r.done_at!) === iso);
    const picks = [...finished, ...written.filter((r) => !finished.includes(r)).reverse()]
      .filter((r) => !engineTasks.has(r.id))
      .slice(0, 2)
      .map((r) => byId.get(r.id)!);
    days.push({ iso, written: written.length, finished: finished.length, items: picks });
  }

  // Tags on the week's notes
  const ids = items.map((i) => i.nodeId);
  const tagRows = ids.length
    ? await adapter.query<{ node_id: string; name: string }>(
        `SELECT nt.node_id, t.content AS name FROM node_tag nt
         JOIN node t ON t.id = nt.tag_def_id
         WHERE t.deleted_at IS NULL AND nt.node_id IN (${ids.map(() => '?').join(',')})`,
        ids
      )
    : [];
  const tagsOf = new Map<string, string[]>();
  for (const t of tagRows) {
    const name = (t.name || '').trim();
    if (!name) continue;
    tagsOf.set(t.node_id, [...(tagsOf.get(t.node_id) || []), name]);
  }

  // Sections: one per tag in use (task last), then the rest
  const groups = new Map<string, WeekItem[]>();
  for (const item of items) {
    if (engineTasks.has(item.nodeId)) continue;
    const tags = (tagsOf.get(item.nodeId) || []).sort((a, b) => Number(a === 'task') - Number(b === 'task') || a.localeCompare(b));
    const key = tags[0] ?? (item.isTask ? '\u0000Tasks' : '\u0000Notes');
    groups.set(key, [...(groups.get(key) || []), item]);
  }
  const sections: WeekSection[] = [...groups.entries()]
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .slice(0, 4)
    .map(([key, list]) => {
      const sorted = [...list].sort((a, b) => Number(b.done) - Number(a.done));
      const tag = key.startsWith('\u0000') ? null : key;
      return {
        title: tag ?? key.slice(1),
        tag,
        items: sorted.slice(0, 4),
        more: Math.max(0, sorted.length - 4),
      };
    });

  // Numbers
  const written = rows.filter((r) => inWeek(r.created_at)).length;
  const finished = rows.filter((r) => inWeek(r.done_at)).length;
  const stillOpen = rows.filter((r) => inWeek(r.created_at) && taskIds.has(r.id) && r.done_at == null).length;
  const activeDays = days.filter((d) => d.written + d.finished > 0).length;
  const tagUse = new Map<string, number>();
  for (const list of tagsOf.values()) for (const n of list) if (n !== 'task') tagUse.set(n, (tagUse.get(n) || 0) + 1);
  const topTag = [...tagUse.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  const mainTag = topTag && topTag[1] >= 2 ? topTag[0] : null;
  const metrics = { written, finished, stillOpen, activeDays, mainTag };

  // Patterns, each with the notes and days behind it
  const patterns: WeekPattern[] = [];

  // 1. Tasks left open: not finished, not touched for a few days
  const openRows = (
    await adapter.query<Row>(
      `SELECT n.id, n.content, n.created_at, n.updated_at, n.done_at ${WITH_PARENTS}
       WHERE n.kind = 'content' AND n.deleted_at IS NULL AND n.done_at IS NULL AND n.content != ''
         AND n.created_at <= ? AND n.created_at >= ?
         AND ${NOT_A_SAVED_REVIEW}
       ORDER BY n.created_at ASC, n.id ASC`,
      [horizon - LEFT_OPEN_AFTER, horizon - LEFT_OPEN_LOOKBACK]
    )
  )
    .map((r) => ({ ...r, created_at: Number(r.created_at), updated_at: Number(r.updated_at), done_at: null }))
    .filter((r) => keep(r) && taskIds.has(r.id) && !engineTasks.has(r.id) && r.updated_at <= horizon - LEFT_OPEN_AFTER);
  for (const r of openRows.slice(0, 2)) {
    patterns.push({ kind: 'left_open', nodeId: r.id, content: r.content, sinceIso: isoDay(r.created_at) });
  }

  // 2. Notes that read like a to-do but are not tasks yet
  for (const r of rows) {
    if (patterns.filter((p) => p.kind === 'not_a_task').length >= 2) break;
    if (taskIds.has(r.id) || r.done_at != null || engineTasks.has(r.id) || !inWeek(r.created_at)) continue;
    if (detectAction(r.content)) {
      patterns.push({ kind: 'not_a_task', nodeId: r.id, content: r.content, dayIso: isoDay(r.created_at) });
    }
  }

  // 3. Something that keeps coming up on three or more days
  const written7 = rows.filter((r) => inWeek(r.created_at));
  if (written7.length >= MIN_PATTERN_DAYS) {
    const texts = written7.map((r) => plainText(r.content));
    const corpusRows = await adapter.query<{ content: string }>(
      `SELECT content FROM node WHERE kind = 'content' AND deleted_at IS NULL AND content != ''
       ORDER BY updated_at DESC LIMIT 3000`
    );
    const corpus = buildCorpus(corpusRows.map((r) => plainText(r.content || '')));
    const candidates = [
      ...[...tagUse.keys()].map((t) => ({ phrase: `#${t}`, match: (id: string) => (tagsOf.get(id) || []).includes(t) })),
      ...keyPhrases(texts, corpus, 8).map((p) => {
        const want = words(p.phrase);
        return {
          phrase: p.phrase,
          match: (id: string) => {
            const w = words(plainText(byId.get(id)?.content || ''));
            return want.every((x) => w.some((y) => y.startsWith(x.slice(0, Math.max(4, x.length - 2)))));
          },
        };
      }),
    ];
    for (const c of candidates) {
      const hits = written7.filter((r) => c.match(r.id));
      const hitDays = [...new Set(hits.map((r) => isoDay(r.created_at)))].sort();
      if (hitDays.length >= MIN_PATTERN_DAYS) {
        patterns.push({ kind: 'keeps_coming_up', phrase: c.phrase, days: hitDays, nodeIds: hits.map((h) => h.id) });
        break;
      }
    }
  }

  // Carry into next week: tasks left open, then this week's open tasks
  const carry: WeekItem[] = [];
  const seen = new Set<string>();
  for (const r of [...openRows, ...rows.filter((x) => taskIds.has(x.id) && x.done_at == null)]) {
    if (seen.has(r.id) || engineTasks.has(r.id) || carry.length >= 5) continue;
    seen.add(r.id);
    carry.push(byId.get(r.id) ?? toItem(r));
  }

  const { week, year } = isoWeek(startAt);
  return { startAt, endAt, week, year, days, metrics, line: weekLine(metrics), sections, patterns, carry };
}
