import { describe, it, expect, beforeEach } from 'vitest';
import { MemoryStorageAdapter, HecateDatabase, StorageAdapter } from '@hecate/storage';
import { DefaultReflectionEngine } from '../src/engine';
import { SeededRNG } from '../src/scoring/bandit';
import {
  Embedder,
  FakeEmbedder,
  cosine,
  centroid,
  nearestCentroid,
  agglomerativeCluster,
  kMeansCluster,
  encodeVector,
  decodeVector,
  textHash,
  EmbeddingStore,
  findRelatedByEmbedding,
  clusterThemes,
  groupDuplicates,
  HintedTaskDetector,
  SemanticIndex,
} from '../src/embeddings';

const DAY = 24 * 60 * 60 * 1000;

/** Imitates the desktop bridge: parameters and rows cross as JSON, so typed arrays do not survive. */
class JsonBridgeAdapter implements StorageAdapter {
  constructor(private inner: StorageAdapter) {}
  execute(sql: string, params: any[] = []) {
    return this.inner.execute(sql, JSON.parse(JSON.stringify(params)));
  }
  async query<T = any>(sql: string, params: any[] = []): Promise<T[]> {
    const rows = await this.inner.query(sql, JSON.parse(JSON.stringify(params)));
    return JSON.parse(JSON.stringify(rows, (_k, v) => (v instanceof Uint8Array ? Array.from(v) : v)));
  }
  transaction<T>(fn: () => Promise<T>) {
    return this.inner.transaction(fn);
  }
  close() {
    return this.inner.close();
  }
}

class BrokenEmbedder implements Embedder {
  id = 'broken';
  dim = 8;
  calls = 0;
  async embed(): Promise<Float32Array[]> {
    this.calls++;
    throw new Error('model failed to load');
  }
}

describe('vector helpers', () => {
  const fake = new FakeEmbedder();

  it('returns unit vectors that are closer for texts sharing words', () => {
    const a = fake.embedOne('book flights to Lisbon');
    const b = fake.embedOne('Lisbon flights are cheap');
    const c = fake.embedOne('water the garden plants');
    expect(cosine(a, a)).toBeCloseTo(1, 5);
    expect(cosine(a, b)).toBeGreaterThan(cosine(a, c));
  });

  it('classifies by nearest centroid', () => {
    const travel = centroid([fake.embedOne('flights hotel Lisbon'), fake.embedOne('passport flights airport')]);
    const garden = centroid([fake.embedOne('plants soil garden'), fake.embedOne('garden seeds watering')]);
    expect(nearestCentroid(fake.embedOne('cheap flights from the airport'), [travel, garden]).index).toBe(0);
    expect(nearestCentroid(fake.embedOne('new seeds for the garden'), [travel, garden]).index).toBe(1);
  });

  it('clusters deterministically and honours k and minSimilarity', () => {
    const texts = ['flights hotel Lisbon', 'Lisbon flights airport', 'garden plants soil', 'plants garden seeds', 'tax invoice accountant'];
    const vecs = texts.map((t) => fake.embedOne(t));
    const byK = agglomerativeCluster(vecs, { k: 3 });
    expect(byK).toEqual(agglomerativeCluster(vecs, { k: 3 }));
    expect(byK[0]).toBe(byK[1]);
    expect(byK[2]).toBe(byK[3]);
    expect(new Set(byK).size).toBe(3);
    expect(new Set(agglomerativeCluster(vecs, { minSimilarity: 0.99 })).size).toBe(5);
    expect(agglomerativeCluster([])).toEqual([]);
  });

  it('runs k-means with fixed seeding to the same answer every time', () => {
    const texts = ['flights hotel Lisbon', 'Lisbon flights airport', 'garden plants soil', 'plants garden seeds', 'tax invoice accountant'];
    const vecs = texts.map((t) => fake.embedOne(t));
    const a = kMeansCluster(vecs, 3);
    expect(a).toEqual(kMeansCluster(vecs, 3));
    expect(a[0]).toBe(a[1]);
    expect(a[2]).toBe(a[3]);
    expect(new Set(a).size).toBe(3);
    expect(kMeansCluster(vecs, 99)).toHaveLength(5);
    expect(kMeansCluster([], 3)).toEqual([]);
  });
});

describe('vector storage format', () => {
  it('round-trips through base64 text, byte arrays and number arrays', () => {
    const v = new Float32Array([0.25, -1.5, 3.14159, 0, 1e-7]);
    const text = encodeVector(v);
    expect(typeof text).toBe('string');
    expect(Array.from(decodeVector(text)!)).toEqual(Array.from(v));
    const bytes = new Uint8Array(v.buffer.slice(0));
    expect(Array.from(decodeVector(bytes)!)).toEqual(Array.from(v));
    expect(Array.from(decodeVector(Array.from(bytes))!)).toEqual(Array.from(v));
  });

  it('rejects wrong sizes and junk', () => {
    expect(decodeVector(encodeVector(new Float32Array(4)), 8)).toBeNull();
    expect(decodeVector('not base64 !!')).toBeNull();
    expect(decodeVector(null)).toBeNull();
  });

  it('hashes text stably', () => {
    expect(textHash('hello')).toBe(textHash('hello'));
    expect(textHash('hello')).not.toBe(textHash('hellp'));
    expect(textHash('hello')).toHaveLength(16);
  });
});

describe('embedding store', () => {
  let adapter: MemoryStorageAdapter;
  let db: HecateDatabase;
  let fake: FakeEmbedder;

  beforeEach(async () => {
    adapter = new MemoryStorageAdapter();
    await adapter.init();
    db = await HecateDatabase.create(adapter);
    await adapter.execute('DELETE FROM node');
    await adapter.execute('DELETE FROM node_tag');
    fake = new FakeEmbedder();
  });

  const count = async () => Number((await adapter.query('SELECT count(*) AS c FROM node_embedding'))[0].c);

  it('embeds each note once and only re-embeds changed text', async () => {
    const a = await db.nodes.create({ content: 'Book flights to Lisbon in March' });
    await db.nodes.create({ content: 'The garden needs new soil this spring' });
    await db.nodes.create({ content: 'ok' }); // too short to mean anything
    const store = new EmbeddingStore(adapter, fake);

    expect(await store.sync()).toEqual({ embedded: 2, removed: 0, pending: 0 });
    expect(await count()).toBe(2);

    expect(await store.sync()).toEqual({ embedded: 0, removed: 0, pending: 0 });
    expect(fake.embedded).toBe(2);

    // Markup-only change: the words are the same, so nothing is re-embedded
    await db.nodes.updateContent(a.id, 'Book **flights** to Lisbon in March');
    expect((await store.sync()).embedded).toBe(0);

    await db.nodes.updateContent(a.id, 'Book trains to Porto in April');
    expect((await store.sync()).embedded).toBe(1);
    expect(fake.embedded).toBe(3);

    const loaded = await store.load();
    expect(loaded).toHaveLength(2);
    expect(cosine(loaded.find((l) => l.nodeId === a.id)!.vec, fake.embedOne('Book trains to Porto in April'))).toBeCloseTo(1, 5);
  });

  it('stays within the per-run budget and finishes over later runs', async () => {
    for (let i = 0; i < 7; i++) await db.nodes.create({ content: `Note number ${i} about project planning` });
    const store = new EmbeddingStore(adapter, fake);
    expect(await store.sync({ maxNotes: 3, batchSize: 2 })).toEqual({ embedded: 3, removed: 0, pending: 4 });

    // A spent time budget stops after the first batch
    let t = 0;
    const slow = await store.sync({ batchSize: 2, budgetMs: 10, clock: () => (t += 100) });
    expect(slow).toEqual({ embedded: 2, removed: 0, pending: 2 });
    expect((await store.sync()).pending).toBe(0);
    expect(await count()).toBe(7);
  });

  it('never embeds private or excluded notes and drops vectors when a note becomes private or is deleted', async () => {
    const privateTag = await db.tags.createTag('private', {});
    const secret = await db.nodes.create({ content: 'Secret diary entry about the surprise party' });
    const child = await db.nodes.create({ content: 'Guest list for the surprise party', parent_id: secret.id });
    await db.tags.applyTag(secret.id, privateTag.id);
    const open = await db.nodes.create({ content: 'Public note about the weekly meal plan' });
    const later = await db.nodes.create({ content: 'Thoughts on switching to a standing desk' });
    const gone = await db.nodes.create({ content: 'A note that will be deleted very soon' });

    const store = new EmbeddingStore(adapter, fake);
    await store.sync();
    const ids = async () => (await adapter.query('SELECT node_id FROM node_embedding')).map((r: any) => r.node_id);
    expect(await ids()).not.toContain(secret.id);
    expect(await ids()).not.toContain(child.id);
    expect((await ids()).sort()).toEqual([open.id, later.id, gone.id].sort());

    await adapter.execute('UPDATE node SET meta = ? WHERE id = ?', [JSON.stringify({ aiExclude: true }), later.id]);
    await adapter.execute('UPDATE node SET deleted_at = ? WHERE id = ?', [Date.now(), gone.id]);
    // Even before the next sync, a newly excluded note is not read back
    expect((await store.load()).map((l) => l.nodeId)).toEqual([open.id]);
    expect((await store.sync()).removed).toBe(2);
    expect(await ids()).toEqual([open.id]);
  });

  it('re-embeds everything when the model changes', async () => {
    await db.nodes.create({ content: 'Book flights to Lisbon in March' });
    await new EmbeddingStore(adapter, fake).sync();
    const other = new FakeEmbedder(32);
    other.id = 'fake-other';
    const store = new EmbeddingStore(adapter, other);
    expect(await store.load()).toHaveLength(0);
    expect((await store.sync()).embedded).toBe(1);
    expect((await store.load())[0].vec).toHaveLength(32);
  });

  it('works when parameters and rows cross a JSON bridge, as on desktop', async () => {
    await db.nodes.create({ content: 'Book flights to Lisbon in March' });
    const bridged = new JsonBridgeAdapter(adapter);
    const store = new EmbeddingStore(bridged, fake);
    expect((await store.sync()).embedded).toBe(1);
    const [row] = await store.load();
    expect(cosine(row.vec, fake.embedOne('Book flights to Lisbon in March'))).toBeCloseTo(1, 5);

    // A row written as a true BLOB comes back from Rust as an array of numbers
    const v = fake.embedOne('Book flights to Lisbon in March');
    await adapter.execute('UPDATE node_embedding SET vec = ?', [new Uint8Array(v.buffer.slice(0))]);
    expect(cosine((await store.load())[0].vec, v)).toBeCloseTo(1, 5);
  });
});

describe('features built on embeddings', () => {
  const synonyms = { airfare: 'flight', portugal: 'lisbon', quote: 'proposal', customer: 'client' };
  const fake = new FakeEmbedder(128, synonyms);

  it('groups notes into named themes', () => {
    const texts = [
      'Flights to Lisbon are cheapest in March',
      'Airfare for the Portugal trip drops in spring',
      'Lisbon flights need booking soon',
      'The garden soil needs compost',
      'Plant tomatoes in the garden soil',
    ];
    const themes = clusterThemes(
      texts.map((text, i) => ({ id: `n${i}`, text, vec: fake.embedOne(text) })),
      { k: 2, minSize: 2 }
    );
    expect(themes).toHaveLength(2);
    expect(themes[0].nodeIds.sort()).toEqual(['n0', 'n1', 'n2']);
    expect(themes[0].label).toMatch(/lisbon|flights/);
    expect(themes[1].label).toMatch(/garden|soil/);
  });

  it('groups the same task worded twice and keeps different tasks apart', () => {
    const tasks = ['Book flights to Lisbon', 'Book the airfare to Portugal', 'Call the dentist about a cleaning'];
    const groups = groupDuplicates(tasks, (t) => fake.embedOne(t), 0.6);
    expect(groups).toEqual([['Book flights to Lisbon', 'Book the airfare to Portugal'], ['Call the dentist about a cleaning']]);
  });

  it('keeps rule-based detection first and adds hints only for what the rules pass over', async () => {
    const detector = await HintedTaskDetector.create(fake, 0.05);
    const explicit = 'I need to book flights to Lisbon';
    expect(detector.detect(explicit, fake.embedOne(explicit))).toMatchObject({ rule: 'obligation', title: 'Book flights to Lisbon' });

    const hinted = 'The invoice from the accountant is still unpaid';
    const found = detector.detect(hinted, fake.embedOne(hinted));
    expect(found).toMatchObject({ rule: 'hinted', title: hinted });
    expect(found!.confidence).toBeLessThanOrEqual(0.45);

    const statement = 'The museum was quiet on a Tuesday morning';
    expect(detector.detect(statement, fake.embedOne(statement))).toBeNull();
    // Regrets are rejected by the rules and must not return as hints
    const regret = 'We should have chased the unpaid invoice from the accountant';
    expect(detector.detect(regret, fake.embedOne(regret))).toBeNull();
  });
});

describe('engine with an optional embedder', () => {
  let adapter: MemoryStorageAdapter;
  let db: HecateDatabase;
  const now = Date.now();

  beforeEach(async () => {
    adapter = new MemoryStorageAdapter();
    await adapter.init();
    db = await HecateDatabase.create(adapter);
    await adapter.execute('DELETE FROM node');
    await adapter.execute('DELETE FROM node_tag');
  });

  const seedParaphrases = async () => {
    const a = await db.nodes.create({ content: 'Airfare for the Portugal trip drops in early spring' });
    const b = await db.nodes.create({ content: 'Flights to Lisbon are cheapest in March' });
    await db.nodes.create({ content: 'The kitchen shelves were painted green' });
    return [a.id, b.id].sort();
  };
  const synonyms = { airfare: 'flight', portugal: 'lisbon', spring: 'march', drop: 'cheapest' };

  it('finds related notes that share meaning but few words', async () => {
    const ids = await seedParaphrases();
    const semantic = new SemanticIndex(adapter, new FakeEmbedder(128, synonyms));
    expect(await semantic.findConnections(now)).toBeNull(); // nothing embedded yet: caller falls back
    await semantic.sync();
    const pairs = (await semantic.findConnections(now, { threshold: 0.5 }))!;
    expect(pairs).toHaveLength(1);
    expect([pairs[0].nodeAId, pairs[0].nodeBId].sort()).toEqual(ids);
  });

  it('skips pairs that are already linked or parent and child', async () => {
    const a = await db.nodes.create({ content: 'Flights to Lisbon are cheapest in March' });
    const b = await db.nodes.create({ content: 'Lisbon flights cheapest when booked in March' });
    await db.nodes.create({ content: 'March flights to Lisbon are the cheapest', parent_id: a.id });
    const store = new EmbeddingStore(adapter, new FakeEmbedder(128));
    await store.sync();
    const all = await store.load();
    expect((await findRelatedByEmbedding(adapter, all, now, { threshold: 0.5 })).length).toBeGreaterThan(0);
    await adapter.execute("INSERT INTO ref (source_node_id, target_node_id, kind) VALUES (?, ?, 'inline')", [a.id, b.id]);
    const after = await findRelatedByEmbedding(adapter, all, now, { threshold: 0.5 });
    expect(after.some((p) => [p.nodeAId, p.nodeBId].includes(a.id) && [p.nodeAId, p.nodeBId].includes(b.id))).toBe(false);
    expect(after.some((p) => p.nodeAId === a.id || p.nodeBId === a.id)).toBe(false);
  });

  it('offers a connect reflection through the engine once vectors exist', async () => {
    const ids = await seedParaphrases();
    const engine = new DefaultReflectionEngine(adapter, undefined, undefined, new SeededRNG(7));
    engine.setEmbedder(new FakeEmbedder(128, synonyms));
    expect(await engine.syncEmbeddings()).toMatchObject({ embedded: 3, pending: 0 });
    const pairs = await engine.getSemanticIndex()!.findConnections(now, { threshold: 0.5 });
    expect([pairs![0].nodeAId, pairs![0].nodeBId].sort()).toEqual(ids);
  });

  it('behaves exactly as without a model when the model fails', async () => {
    const seed = async (target: HecateDatabase, a: MemoryStorageAdapter) => {
      await a.execute('DELETE FROM node');
      await a.execute('DELETE FROM node_tag');
      const idea = await target.tags.createTag('idea', {});
      const n = await target.nodes.create({ content: 'Build a hex legged walking robot' });
      await target.tags.applyTag(n.id, idea.id);
      await a.execute('UPDATE node SET created_at = ?, updated_at = ? WHERE id = ?', [now - 3 * DAY, now - 3 * DAY, n.id]);
      const first = await target.nodes.create({ content: 'Robot legs need six servo motors each' });
      await target.nodes.create({ content: 'Six servo motors drive every robot leg' });
      // Distinct edit times, so both databases list the pair in the same order
      await a.execute('UPDATE node SET updated_at = ? WHERE id = ?', [now - 60000, first.id]);
    };
    const shape = (rs: any[]) => rs.map((r) => ({ kind: r.kind, title: r.title, slot: r.slot, category: r.category }));

    await seed(db, adapter);
    const plain = new DefaultReflectionEngine(adapter, undefined, undefined, new SeededRNG(42));
    const expected = shape(await plain.getToday());

    const adapter2 = new MemoryStorageAdapter();
    await adapter2.init();
    const db2 = await HecateDatabase.create(adapter2);
    await seed(db2, adapter2);
    const withBroken = new DefaultReflectionEngine(adapter2, undefined, undefined, new SeededRNG(42));
    const broken = new BrokenEmbedder();
    withBroken.setEmbedder(broken);
    expect(await withBroken.syncEmbeddings()).toBeNull();
    expect(withBroken.getSemanticIndex()!.available).toBe(false);
    expect(shape(await withBroken.getToday())).toEqual(expected);
    // A failed model is not retried on every refresh
    await withBroken.refresh({ reason: 'manual' });
    expect(broken.calls).toBe(1);
    expect(await withBroken.getSemanticIndex()!.themes(now)).toEqual([]);
    expect(await withBroken.getSemanticIndex()!.tasks(now)).toEqual([]);
    expect(Number((await adapter2.query('SELECT count(*) AS c FROM node_embedding'))[0].c)).toBe(0);
  });

  it('lists tasks once when two notes ask for the same thing', async () => {
    await db.nodes.create({ content: 'I need to book flights to Lisbon' });
    await db.nodes.create({ content: 'Remember to book the Lisbon flights' });
    await db.nodes.create({ content: 'Call the dentist to schedule a cleaning' });
    await db.nodes.create({ content: 'The museum was quiet on a Tuesday morning' });
    const semantic = new SemanticIndex(adapter, new FakeEmbedder(128));
    await semantic.sync();
    const tasks = await semantic.tasks(now);
    expect(tasks).toHaveLength(2);
    const flights = tasks.find((t) => /flights/i.test(t.title))!;
    expect(flights.duplicateNodeIds).toHaveLength(1);
    expect(tasks.find((t) => /dentist/i.test(t.title))!.duplicateNodeIds).toEqual([]);
  });
});
