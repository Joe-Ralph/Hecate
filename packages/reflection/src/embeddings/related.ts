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

/**
 * Remembers, between refreshes, which notes came out similar to which.
 * Comparing every recent note against the whole workspace on every refresh
 * cost about 2 s on a large workspace; with this, a refresh only compares
 * notes whose text (and so vector) changed since the last one.
 */
export class RelatedCache {
  /** Per compared note: its stamp and the notes at or above the threshold, with similarity. */
  private hits = new Map<string, { stamp: string; near: Map<string, number> }>();
  /** Stamp of every note seen last time, to tell which ones changed. */
  private stamps = new Map<string, string>();
  private threshold = NaN;
  /** Comparisons made by the last call; for tests and timing. */
  lastComparisons = 0;

  clear(): void {
    this.hits.clear();
    this.stamps.clear();
    this.threshold = NaN;
  }

  /**
   * Similar notes for each of `compared` against all of `all`, at or above
   * `threshold`. Unchanged pairs come from the cache.
   */
  update(compared: StoredEmbedding[], all: StoredEmbedding[], threshold: number): Map<string, Map<string, number>> {
    if (threshold !== this.threshold) {
      this.clear();
      this.threshold = threshold;
    }
    let comparisons = 0;
    const current = new Map<string, string>();
    for (const e of all) {
      current.set(e.nodeId, stampOf(e));
    }
    // Notes that are new, edited or gone since the last call
    const changed: StoredEmbedding[] = [];
    const stale = new Set<string>();
    for (const e of all) {
      if (this.stamps.get(e.nodeId) !== current.get(e.nodeId)) {
        changed.push(e);
        stale.add(e.nodeId);
      }
    }
    for (const id of this.stamps.keys()) if (!current.has(id)) stale.add(id);

    const wanted = new Set(compared.map((e) => e.nodeId));
    for (const id of [...this.hits.keys()]) if (!wanted.has(id)) this.hits.delete(id);

    for (const a of compared) {
      const cached = this.hits.get(a.nodeId);
      if (cached && cached.stamp === current.get(a.nodeId)) {
        // Unchanged: forget pairs with notes that changed or went, then compare against just those
        for (const id of stale) cached.near.delete(id);
        for (const b of changed) {
          if (b.nodeId === a.nodeId) continue;
          comparisons++;
          const sim = dot(a.vec, b.vec);
          if (sim >= threshold) cached.near.set(b.nodeId, sim);
        }
        continue;
      }
      const near = new Map<string, number>();
      for (const b of all) {
        if (b.nodeId === a.nodeId) continue;
        comparisons++;
        const sim = dot(a.vec, b.vec);
        if (sim >= threshold) near.set(b.nodeId, sim);
      }
      this.hits.set(a.nodeId, { stamp: current.get(a.nodeId)!, near });
    }
    this.stamps = current;
    this.lastComparisons = comparisons;
    const out = new Map<string, Map<string, number>>();
    for (const a of compared) out.set(a.nodeId, this.hits.get(a.nodeId)!.near);
    return out;
  }
}

/** Same text and vector means the same comparisons; a few vector values catch a model change. */
function stampOf(e: StoredEmbedding): string {
  const v = e.vec;
  return `${v.length}:${v[0]}:${v[1]}:${v[v.length - 1]}:${e.text}`;
}

export async function findRelatedByEmbedding(
  adapter: StorageAdapter,
  embeddings: StoredEmbedding[],
  now: number = Date.now(),
  opts: RelatedOptions = {},
  cache: RelatedCache = new RelatedCache()
): Promise<UnlinkedConnectionPair[]> {
  const threshold = opts.threshold ?? RELATED_THRESHOLD;
  const since = now - (opts.recentDays ?? 30) * 24 * 60 * 60 * 1000;
  const recent = embeddings
    .filter((e) => e.updatedAt >= since)
    .sort((a, b) => b.updatedAt - a.updatedAt || a.nodeId.localeCompare(b.nodeId))
    .slice(0, opts.maxRecent ?? 300);
  if (recent.length === 0 || embeddings.length < 2) return [];

  const near = cache.update(recent, embeddings, threshold);

  const refs = await adapter.query<{ source_node_id: string; target_node_id: string }>(
    'SELECT source_node_id, target_node_id FROM ref'
  );
  const linked = new Set<string>();
  for (const r of refs) {
    linked.add(`${r.source_node_id}:${r.target_node_id}`);
    linked.add(`${r.target_node_id}:${r.source_node_id}`);
  }

  const byId = new Map(embeddings.map((e) => [e.nodeId, e]));
  // A pair of two recent notes is reported once, led by the more recent one
  const order = new Map(recent.map((e, i) => [e.nodeId, i]));
  const pairs: UnlinkedConnectionPair[] = [];
  recent.forEach((a, i) => {
    for (const [bId, similarity] of near.get(a.nodeId) ?? []) {
      const b = byId.get(bId);
      if (!b) continue;
      const bOrder = order.get(bId);
      if (bOrder !== undefined && bOrder < i) continue;
      if (a.parentId === b.nodeId || b.parentId === a.nodeId) continue;
      if (linked.has(`${a.nodeId}:${b.nodeId}`)) continue;
      // The same sentence written twice is a duplicate, not a connection worth making
      if (a.text.toLowerCase() === b.text.toLowerCase()) continue;
      pairs.push({
        nodeAId: a.nodeId,
        nodeATitle: a.text.slice(0, 70),
        nodeBId: b.nodeId,
        nodeBTitle: b.text.slice(0, 70),
        similarity,
      });
    }
  });
  return pairs
    .sort(
      (x, y) =>
        y.similarity - x.similarity || x.nodeAId.localeCompare(y.nodeAId) || x.nodeBId.localeCompare(y.nodeBId)
    )
    .slice(0, opts.limit ?? 20);
}
