import { StorageAdapter } from '@hecate/storage';
import { Candidate } from '../types';
import { EngineConfig, DEFAULT_CONFIG } from '../config';
import { EligibilityChecker } from '../signals/eligibility';
import { detectAction, actionSignature } from '../text/actions';
import { plainText } from '../text/tokens';

const DAY_MS = 24 * 60 * 60 * 1000;
const EXCERPT_LENGTH = 110;

/** A short quotable piece of a note. */
export function excerptOf(content: string, max = EXCERPT_LENGTH): string {
  const text = plainText(content);
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/**
 * Ids of the nodes that already are tasks: they carry the `task` tag or any
 * tag that shows a checkbox.
 */
export async function loadCheckboxNodeIds(adapter: StorageAdapter): Promise<Set<string>> {
  const tagDefs = await adapter.query<{ id: string; content: string; meta: string | null }>(
    "SELECT id, content, meta FROM node WHERE kind = 'tagDef' AND deleted_at IS NULL"
  );
  const checkboxTagIds: string[] = [];
  for (const t of tagDefs) {
    let showCheckbox = false;
    try {
      showCheckbox = Boolean(t.meta && JSON.parse(t.meta).showCheckbox);
    } catch {}
    if (showCheckbox || (t.content || '').trim().toLowerCase() === 'task') checkboxTagIds.push(t.id);
  }
  if (checkboxTagIds.length === 0) return new Set();
  const rows = await adapter.query<{ node_id: string }>(
    `SELECT node_id FROM node_tag WHERE tag_def_id IN (${checkboxTagIds.map(() => '?').join(',')})`,
    checkboxTagIds
  );
  return new Set(rows.map((r) => r.node_id));
}

/** Ids of nodes carrying one of the tracked tags (#idea, #goal, #project by default). */
async function loadTrackedNodeIds(adapter: StorageAdapter, trackedTags: string[]): Promise<Set<string>> {
  const wanted = new Set(trackedTags.map((t) => t.toLowerCase().replace(/^#/, '')));
  const tagDefs = await adapter.query<{ id: string; content: string }>(
    "SELECT id, content FROM node WHERE kind = 'tagDef' AND deleted_at IS NULL"
  );
  const ids = tagDefs.filter((t) => wanted.has((t.content || '').toLowerCase().replace(/^#/, ''))).map((t) => t.id);
  if (ids.length === 0) return new Set();
  const rows = await adapter.query<{ node_id: string }>(
    `SELECT node_id FROM node_tag WHERE tag_def_id IN (${ids.map(() => '?').join(',')})`,
    ids
  );
  return new Set(rows.map((r) => r.node_id));
}

/**
 * Finds things to do that the user wrote inside ordinary notes ("need to
 * book flights", "TODO: renew passport") and proposes each as a task.
 * No AI: detection is the rule set in text/actions.ts.
 */
export async function generateActionItemCandidates(
  adapter: StorageAdapter,
  config: EngineConfig = DEFAULT_CONFIG,
  now: number = Date.now()
): Promise<Candidate[]> {
  const since = now - config.actionItemWindowDays * DAY_MS;
  const rows = await adapter.query<{
    id: string;
    content: string;
    created_at: number;
    updated_at: number;
    category: string | null;
    importance: number | null;
  }>(
    `SELECT n.id, n.content, n.created_at, n.updated_at, ns.category, ns.importance
     FROM node n
     LEFT JOIN node_signal ns ON ns.node_id = n.id
     WHERE n.kind = 'content' AND n.deleted_at IS NULL AND n.done_at IS NULL
       AND n.updated_at >= ? AND n.content != ''
     ORDER BY n.updated_at DESC, n.id ASC
     LIMIT 2000`,
    [since]
  );
  if (rows.length === 0) return [];

  const eligibility = new EligibilityChecker(adapter);
  await eligibility.refresh();
  const alreadyTasks = await loadCheckboxNodeIds(adapter);
  // Tracked notes (#idea, #project…) are worked on through the maturity ladder instead
  const tracked = await loadTrackedNodeIds(adapter, config.trackedTags);

  // Sources and wordings that were already turned into a task or dealt with
  const handledSources = new Set<string>();
  const handledSignatures = new Set<string>();
  const earlier = await adapter.query<{ title: string; source_node_ids: string | null }>(
    `SELECT title, source_node_ids FROM reflection
     WHERE kind = 'action_item'
       AND (status = 'done' OR saved_node_id IS NOT NULL
            OR (status = 'skipped' AND skip_reason = 'already_did'))`
  );
  for (const e of earlier) {
    try {
      const first = e.source_node_ids ? JSON.parse(e.source_node_ids)[0] : null;
      if (first) handledSources.add(first);
    } catch {}
    const sig = actionSignature(e.title || '');
    if (sig) handledSignatures.add(sig);
  }

  const mutes = await adapter.query<{ scope: string; target_id: string }>(
    "SELECT scope, target_id FROM mute WHERE scope IN ('node', 'signature') AND (until IS NULL OR until > ?)",
    [now]
  );
  const mutedNodes = new Set(mutes.filter((m) => m.scope === 'node').map((m) => m.target_id));
  const mutedSignatures = new Set(mutes.filter((m) => m.scope === 'signature').map((m) => m.target_id));

  const found: Array<{ candidate: Candidate; rank: number; updatedAt: number }> = [];
  const seenSignatures = new Set<string>();

  for (const r of rows) {
    if (alreadyTasks.has(r.id) || tracked.has(r.id) || handledSources.has(r.id) || mutedNodes.has(r.id)) continue;
    const item = detectAction(r.content || '');
    if (!item) continue;
    if (!eligibility.isEligible(r.id)) continue;

    const signature = actionSignature(item.title);
    if (!signature || handledSignatures.has(signature) || mutedSignatures.has(signature)) continue;
    // The same task written in two notes is one task; rows are newest first
    if (seenSignatures.has(signature)) continue;
    seenSignatures.add(signature);

    const noteImportance = r.importance === null || r.importance === undefined ? 0.5 : Number(r.importance);
    found.push({
      rank: item.confidence + (item.hasDeadline ? 0.2 : 0),
      updatedAt: Number(r.updated_at),
      candidate: {
        kind: 'action_item',
        sourceNodeIds: [r.id],
        category: r.category || 'work',
        durationMin: 10,
        facts: {
          title: item.title,
          rule: item.rule,
          confidence: item.confidence,
          hasDeadline: item.hasDeadline,
          signature,
          tags: [`rule:${item.rule}`],
          ageDays: Math.max(0, Math.floor((now - Number(r.created_at)) / DAY_MS)),
          excerpt: excerptOf(r.content || ''),
        },
        baseScoreHints: {
          maturityGap: item.confidence,
          importance: item.hasDeadline ? Math.max(0.9, noteImportance) : noteImportance,
        },
      },
    });
  }

  found.sort(
    (a, b) =>
      b.rank - a.rank ||
      b.updatedAt - a.updatedAt ||
      a.candidate.sourceNodeIds[0].localeCompare(b.candidate.sourceNodeIds[0])
  );
  return found.slice(0, config.actionItemMaxCandidates).map((f) => f.candidate);
}
