import { describe, it, expect, beforeEach } from 'vitest';
import { MemoryStorageAdapter, HecateDatabase } from '@hecate/storage';
import { DefaultReflectionEngine } from '../src/engine';
import { SeededRNG } from '../src/scoring/bandit';
import { FakeEmbedder, Embedder } from '../src/embeddings/embedder';
import { Candidate } from '../src/types';

/**
 * The static engine with the optional on-device model attached: the model
 * may only refine what the rules found, and losing it must change nothing.
 */
describe('static engine with the optional model', () => {
  let adapter: MemoryStorageAdapter;
  let db: HecateDatabase;

  const actionItems = async (engine: DefaultReflectionEngine): Promise<Candidate[]> => {
    const all: Candidate[] = await (engine as any).candidateGen.generateAll(Date.now());
    return all.filter((c) => c.kind === 'action_item');
  };
  const newEngine = () => new DefaultReflectionEngine(adapter, undefined, { autoCreateTasks: false }, new SeededRNG(7));

  beforeEach(async () => {
    adapter = new MemoryStorageAdapter();
    await adapter.init();
    db = await HecateDatabase.create(adapter);
    // The same task written twice in different words, plus an unrelated one
    await db.nodes.create({ content: 'I need to call the dentist' });
    await db.nodes.create({ content: 'Must phone the dentist' });
    await db.nodes.create({ content: 'Remember to renew the passport' });
  });

  it('without a model, differently worded copies of a task are both offered', async () => {
    const titles = (await actionItems(newEngine())).map((c) => c.facts.title);
    expect(titles).toContain('Call the dentist');
    expect(titles).toContain('Phone the dentist');
    expect(titles).toContain('Renew the passport');
  });

  it('with a model, the same task in two notes is offered once', async () => {
    const engine = newEngine();
    engine.setEmbedder(new FakeEmbedder(64, { phone: 'call' }));
    await engine.syncEmbeddings();

    const titles = (await actionItems(engine)).map((c) => c.facts.title);
    const dentist = titles.filter((t: string) => /dentist/i.test(t));
    expect(dentist).toHaveLength(1);
    expect(titles).toContain('Renew the passport');
  });

  it('a model that fails leaves the rule-based result untouched', async () => {
    const broken: Embedder = {
      id: 'broken',
      dim: 64,
      embed: async () => {
        throw new Error('model unavailable');
      },
    };
    const plain = (await actionItems(newEngine())).map((c) => c.facts.title).sort();

    const engine = newEngine();
    engine.setEmbedder(broken);
    await engine.syncEmbeddings();
    const withBroken = (await actionItems(engine)).map((c) => c.facts.title).sort();
    expect(withBroken).toEqual(plain);

    const rollups = await engine.getRollups('week');
    expect(rollups).toHaveLength(1);
    expect(rollups[0].text).not.toMatch(/undefined|null/);
  });

  it('summaries take their themes from the model when it has grouped the notes', async () => {
    for (const text of [
      'Lisbon flights are cheapest in March',
      'Compare Lisbon flights on two airlines',
      'Lisbon flights from the north leave early',
    ]) {
      await db.nodes.create({ content: text });
    }
    const engine = newEngine();
    engine.setEmbedder(new FakeEmbedder(64));
    await engine.syncEmbeddings();

    let asked = 0;
    const builder = (engine as any).rollupBuilder;
    const original = builder.themeFinder;
    builder.themeFinder = async (a: number, b: number) => {
      asked++;
      return original(a, b);
    };
    const [week] = await engine.getRollups('week');
    expect(asked).toBeGreaterThan(0);
    expect(week.text.toLowerCase()).toMatch(/lisbon|flights/);

    // Detaching the model returns summaries to key phrases
    engine.setEmbedder(null);
    expect((engine as any).rollupBuilder.themeFinder).toBeUndefined();
    expect((engine as any).candidateGen.duplicateFilter).toBeUndefined();
  });
});
