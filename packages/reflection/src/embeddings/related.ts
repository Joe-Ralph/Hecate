/**
 * Related-but-unlinked notes by meaning: the embedding counterpart of
 * `signals/connections.ts`, which compares shared words.
 */

import { StorageAdapter } from '@hecate/storage';
import type { UnlinkedConnectionPair } from '../signals/connections';
import { dot } from './math';
import type { StoredEmbedding } from './store';

/**
 * Cosine at or above which two notes count as related. Chosen from a sweep
 * over the shared evaluation set with all-MiniLM-L6-v2 (see
 * docs/local-model-evaluation.md); it is specific to that model.
 */
export const RELATED_THRESHOLD = 0.45;

export interface RelatedOptions {
  threshold?: number;
  /** Only pairs with at least one note edited this recently are proposed. */
  recentDays?: number;
  /** Cap on recent notes compared against the whole workspace. */
  maxRecent?: number;
  limit?: number;
}

export async function findRelatedByEmbedding(
  adapter: StorageAdapter,
  embeddings: StoredEmbedding[],
  now: number = Date.now(),
  opts: RelatedOptions = {}
): Promise<UnlinkedConnectionPair[]> {
  const threshold = opts.threshold ?? RELATED_THRESHOLD;
  const since = now - (opts.recentDays ?? 30) * 24 * 60 * 60 * 1000;
  const recent = embeddings
    .filter((e) => e.updatedAt >= since)
    .sort((a, b) => b.updatedAt - a.updatedAt || a.nodeId.localeCompare(b.nodeId))
    .slice(0, opts.maxRecent ?? 300);
  if (recent.length === 0 || embeddings.length < 2) return [];

  const refs = await adapter.query<{ source_node_id: string; target_node_id: string }>(
    'SELECT source_node_id, target_node_id FROM ref'
  );
  const linked = new Set<string>();
  for (const r of refs) {
    linked.add(`${r.source_node_id}:${r.target_node_id}`);
    linked.add(`${r.target_node_id}:${r.source_node_id}`);
  }

  const seen = new Set<string>();
  const pairs: UnlinkedConnectionPair[] = [];
  for (const a of recent) {
    for (const b of embeddings) {
      if (a.nodeId === b.nodeId) continue;
      const key = a.nodeId < b.nodeId ? `${a.nodeId}:${b.nodeId}` : `${b.nodeId}:${a.nodeId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (a.parentId === b.nodeId || b.parentId === a.nodeId) continue;
      if (linked.has(key)) continue;
      // The same sentence written twice is a duplicate, not a connection worth making
      if (a.text.toLowerCase() === b.text.toLowerCase()) continue;
      const similarity = dot(a.vec, b.vec);
      if (similarity >= threshold) {
        pairs.push({
          nodeAId: a.nodeId,
          nodeATitle: a.text.slice(0, 70),
          nodeBId: b.nodeId,
          nodeBTitle: b.text.slice(0, 70),
          similarity,
        });
      }
    }
  }
  return pairs
    .sort((x, y) => y.similarity - x.similarity || x.nodeAId.localeCompare(y.nodeAId))
    .slice(0, opts.limit ?? 20);
}
