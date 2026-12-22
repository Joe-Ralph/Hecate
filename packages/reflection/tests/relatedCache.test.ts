import { describe, it, expect, beforeEach } from 'vitest';
import { MemoryStorageAdapter, HecateDatabase } from '@hecate/storage';
import { findRelatedByEmbedding, RelatedCache } from '../src/embeddings/related';
import { dot, normalize } from '../src/embeddings/math';
import type { StoredEmbedding } from '../src/embeddings/store';
import type { UnlinkedConnectionPair } from '../src/signals/connections';

/** The comparison as it was before the cache: every recent note against every note. */
function reference(embeddings: StoredEmbedding[], now: number, threshold: number, maxRecent = 300): UnlinkedConnectionPair[] {
  const since = now - 30 * 24 * 60 * 60 * 1000;
  const recent = embeddings
    .filter((e) => e.updatedAt >= since)
    .sort((a, b) => b.updatedAt - a.updatedAt || a.nodeId.localeCompare(b.nodeId))
    .slice(0, maxRecent);
  const seen = new Set<string>();
  const pairs: UnlinkedConnectionPair[] = [];
  for (const a of recent) {
    for (const b of embeddings) {
      if (a.nodeId === b.nodeId) continue;
      const key = a.nodeId < b.nodeId ? `${a.nodeId}:${b.nodeId}` : `${b.nodeId}:${a.nodeId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (a.parentId === b.nodeId || b.parentId === a.nodeId) continue;
      if (a.text.toLowerCase() === b.text.toLowerCase()) continue;
      const similarity = dot(a.vec, b.vec);
      if (similarity >= threshold) {
        pairs.push({ nodeAId: a.nodeId, nodeATitle: a.text.slice(0, 70), nodeBId: b.nodeId, nodeBTitle: b.text.slice(0, 70), similarity });
      }
    }
  }
  return pairs
    .sort((x, y) => y.similarity - x.similarity || x.nodeAId.localeCompare(y.nodeAId) || x.nodeBId.localeCompare(y.nodeBId))
    .slice(0, 1000);
}

describe('related notes cache', () => {
  let adapter: MemoryStorageAdapter;
  const now = new Date(2026, 11, 16, 10, 0, 0).getTime();
  const day = 24 * 60 * 60 * 1000;
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const vec = () => normalize(Float32Array.from({ length: 6 }, () => rand() - 0.5));
  const note = (i: number, ageDays: number): StoredEmbedding => ({
    nodeId: `n${String(i).padStart(3, '0')}`,
    parentId: i % 7 === 0 ? `n${String(i - 1).padStart(3, '0')}` : null,
    text: `Note number ${i}`,
    updatedAt: now - ageDays * day,
    vec: vec(),
  });

  beforeEach(async () => {
    adapter = new MemoryStorageAdapter();
    await adapter.init();
    await HecateDatabase.create(adapter);
    seed = 7;
  });

  it('finds the same pairs as a full comparison, through edits, new and deleted notes', async () => {
    let notes = Array.from({ length: 120 }, (_, i) => note(i, i % 50));
    const cache = new RelatedCache();
    const opts = { threshold: 0.6, limit: 1000, maxRecent: 60 };
    const check = async () => {
      const got = await findRelatedByEmbedding(adapter, notes, now, opts, cache);
      expect(got).toEqual(reference(notes, now, 0.6, 60));
      expect(got.length).toBeGreaterThan(0);
    };
    await check();
    const firstRun = cache.lastComparisons;

    // Nothing changed: nothing compared again
    await check();
    expect(cache.lastComparisons).toBe(0);

    // Edit two notes (new text and vector), one of them becomes the most recent
    notes = notes.map((n, i) => (i === 3 || i === 90 ? { ...n, text: `${n.text} edited`, vec: vec(), updatedAt: now - (i === 90 ? 0 : n.updatedAt) } : n));
    await check();
    expect(cache.lastComparisons).toBeLessThan(firstRun / 5);

    // A new note, a deleted note, and one that ages out of the recent window
    notes = [...notes.filter((n) => n.nodeId !== 'n010'), note(500, 0)].map((n) =>
      n.nodeId === 'n001' ? { ...n, updatedAt: now - 40 * day } : n
    );
    await check();
    expect(cache.lastComparisons).toBeLessThan(firstRun / 5);
  });

  it('starts over when the threshold changes', async () => {
    const notes = Array.from({ length: 40 }, (_, i) => note(i, 1));
    const cache = new RelatedCache();
    await findRelatedByEmbedding(adapter, notes, now, { threshold: 0.6, limit: 1000 }, cache);
    const got = await findRelatedByEmbedding(adapter, notes, now, { threshold: 0.3, limit: 1000 }, cache);
    expect(got).toEqual(reference(notes, now, 0.3));
  });
});

describe('vector loading between refreshes', () => {
  it('reads only changed vectors again and drops notes that went away', async () => {
    const { EmbeddingStore } = await import('../src/embeddings/store');
    const { FakeEmbedder } = await import('../src/embeddings/embedder');
    const adapter = new MemoryStorageAdapter();
    await adapter.init();
    const db = await HecateDatabase.create(adapter);
    const a = await db.nodes.create({ content: 'Plan the trip to Lisbon in March' });
    const b = await db.nodes.create({ content: 'Read about tram routes in Lisbon' });
    const store = new EmbeddingStore(adapter, new FakeEmbedder(64));
    await store.sync();
    const first = await store.load();
    const vecA = first.find((e) => e.nodeId === a.id)!.vec;

    let vecReads = 0;
    const orig = adapter.query.bind(adapter);
    (adapter as any).query = (sql: string, params?: unknown[]) => {
      if (/SELECT node_id, vec/.test(sql)) vecReads++;
      return orig(sql, params as any);
    };
    expect((await store.load()).map((e) => e.nodeId).sort()).toEqual([a.id, b.id].sort());
    expect(vecReads).toBe(0);

    await db.nodes.updateContent(a.id, 'Plan the trip to Porto in April instead');
    await store.sync();
    const after = await store.load();
    expect(vecReads).toBe(1);
    const newA = after.find((e) => e.nodeId === a.id)!;
    expect(newA.text).toContain('Porto');
    expect(Array.from(newA.vec)).not.toEqual(Array.from(vecA));

    await db.nodes.deleteNode(b.id);
    expect((await store.load()).map((e) => e.nodeId)).toEqual([a.id]);
  });
});
