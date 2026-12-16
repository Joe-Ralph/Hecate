import { describe, it, expect, beforeEach } from 'vitest';
import { MemoryStorageAdapter, HecateDatabase } from '@hecate/storage';
import { DefaultReflectionEngine } from '../src/engine';
import { RollupBuilder, composeRollupText, weekBounds } from '../src/rollups/build';
import { EVAL_NOTES } from './fixtures/evalNotes';

const DAY = 24 * 60 * 60 * 1000;

async function freshDb() {
  const adapter = new MemoryStorageAdapter();
  await adapter.init();
  const db = await HecateDatabase.create(adapter);
  return { adapter, db };
}

describe('content-based rollups', () => {
  let adapter: MemoryStorageAdapter;
  let db: HecateDatabase;
  let builder: RollupBuilder;

  beforeEach(async () => {
    ({ adapter, db } = await freshDb());
    builder = new RollupBuilder(adapter);
  });

  const seed = async (target: HecateDatabase, themes: string[]) => {
    for (const note of EVAL_NOTES.filter((n) => themes.includes(n.theme))) {
      await target.nodes.create({ content: note.text });
    }
  };
  const rollupRows = (period: string) => adapter.query<any>('SELECT * FROM rollup WHERE period = ?', [period]);

  it('says what the notes are about: themes, quoted highlights and counts', async () => {
    // Older notes on other subjects give the corpus its background
    await seed(db, ['trip', 'health', 'work', 'home']);
    await adapter.execute('UPDATE node SET updated_at = ?, created_at = ? WHERE kind = ?', [
      Date.now() - 40 * DAY,
      Date.now() - 40 * DAY,
      'content',
    ]);
    await seed(db, ['reading']);
    const done = await db.nodes.create({ content: 'Return the borrowed novel' });
    await db.nodes.updateDone(done.id, true);

    const rollup = await builder.buildDailyRollup();
    expect(rollup.source).toBe('extractive');
    expect(rollup.node_count).toBe(8);
    expect(rollup.text).toMatch(/^Today you worked on 8 notes, mostly about /);
    expect(rollup.text.toLowerCase()).toMatch(/deep work|work|focus/);
    expect(rollup.text).toMatch(/Highlights?: “[^”]+”/);
    expect(rollup.text).toContain('1 task completed');
    // r3 and r5 ask for something, r7 is overdue; the done note does not count as open
    expect(rollup.text).toContain('3 possible to-dos spotted in your notes');
    expect(rollup.topics.length).toBeGreaterThan(0);
    expect(rollup.topics.length).toBeLessThanOrEqual(8);
  });

  it('puts active tag names first in topics, then key phrases', async () => {
    const book = await db.tags.createTag('book');
    for (const note of EVAL_NOTES.filter((n) => n.theme === 'reading')) {
      const node = await db.nodes.create({ content: note.text });
      await db.tags.applyTag(node.id, book.id);
    }
    const rollup = await builder.buildDailyRollup();
    expect(rollup.topics[0]).toBe('book');
    expect(rollup.topics.length).toBeGreaterThan(1);
    expect(new Set(rollup.topics.map((t) => t.toLowerCase())).size).toBe(rollup.topics.length);
  });

  it('gives a plain sentence for an empty window', async () => {
    const day = await builder.buildDailyRollup();
    const week = await builder.buildWeeklyRollup();
    for (const r of [day, week]) {
      expect(r.text).not.toMatch(/undefined|NaN|null/);
      expect(r.text.length).toBeGreaterThan(10);
      expect(r.node_count).toBe(0);
      expect(r.topics).toEqual([]);
    }
    expect(day.text).toBe('No notes captured or edited today yet.');
    expect(composeRollupText({ noteCount: 0, themes: [], highlights: [], tasksCompleted: 2, openActionItems: 0, topics: [] }, 'week')).toBe(
      'This week you completed 2 tasks; no notes were captured or edited.'
    );
  });

  it('never quotes or counts private notes', async () => {
    const privateTag = await db.tags.createTag('private');
    const diary = await db.nodes.create({ content: 'Diary' });
    await db.tags.applyTag(diary.id, privateTag.id);
    await db.nodes.create({ content: 'Zanzibar smuggling ledger zanzibar', parent_id: diary.id });
    await db.nodes.create({ content: 'Zanzibar ledger smuggling notes', parent_id: diary.id });
    await db.nodes.create({ content: 'Sourdough starter needs feeding twice a day' });

    const rollup = await builder.buildDailyRollup();
    expect(rollup.node_count).toBe(1);
    expect(JSON.stringify(rollup).toLowerCase()).not.toContain('zanzibar');
    expect(rollup.topics).not.toContain('private');
  });

  it('daily: updates its one row when the day changes instead of adding rows', async () => {
    await db.nodes.create({ content: 'Sourdough starter needs feeding twice a day' });
    const first = await builder.buildDailyRollup();
    const again = await builder.buildDailyRollup();
    expect(again.id).toBe(first.id);
    expect(await rollupRows('day')).toHaveLength(1);

    await db.nodes.create({ content: 'Sourdough crumb improves with a longer cold proof' });
    const changed = await builder.buildDailyRollup();
    expect(changed.id).toBe(first.id);
    expect(changed.text).not.toBe(first.text);
    expect(changed.node_count).toBe(2);
    const rows = await rollupRows('day');
    expect(rows).toHaveLength(1);
    expect(rows[0].text).toBe(changed.text);
  });

  it('daily: cleans up duplicate rows an older version left for the same day', async () => {
    const first = await builder.buildDailyRollup();
    await adapter.execute(
      "INSERT INTO rollup (id, period, start_at, end_at, text, topics, node_count, source, input_hash, created_at) VALUES ('dup', 'day', ?, ?, 'old', '[]', 0, 'extractive', 'daily:x', 1)",
      [first.start_at, first.end_at]
    );
    await builder.buildDailyRollup();
    expect(await rollupRows('day')).toHaveLength(1);
  });

  it('weekly: one row per Monday-start week however often it is asked for', async () => {
    await seed(db, ['reading']);
    const engine = new DefaultReflectionEngine(adapter);
    for (let i = 0; i < 5; i++) await engine.getRollups('week');
    const rows = await rollupRows('week');
    expect(rows).toHaveLength(1);

    const start = new Date(Number(rows[0].start_at));
    expect(start.getDay()).toBe(1);
    expect(start.getHours()).toBe(0);
    expect(Number(rows[0].start_at)).toBe(weekBounds(Date.now()).startAt);
    expect(Number(rows[0].start_at)).toBeLessThanOrEqual(Date.now());
    expect(Number(rows[0].end_at)).toBeGreaterThanOrEqual(Date.now());
    expect(rows[0].input_hash).toMatch(/^week:\d+:[0-9a-f]{8}$/);
    expect(rows[0].text).toMatch(/^This week you worked on 7 notes/);

    // A change in the notes rewrites the same row
    await db.nodes.create({ content: 'Deep Work chapter 5 covers scheduling rituals' });
    const [latest] = await engine.getRollups('week');
    expect(latest.id).toBe(rows[0].id);
    expect(latest.node_count).toBe(8);
    expect(await rollupRows('week')).toHaveLength(1);
  });

  it('weekly: removes legacy rolling-window rows once, keeps real past weeks', async () => {
    const now = Date.now();
    const insert = (id: string, startAt: number, hash: string) =>
      adapter.execute(
        "INSERT INTO rollup (id, period, start_at, end_at, text, topics, node_count, source, input_hash, created_at) VALUES (?, 'week', ?, ?, 'old', '[]', 3, 'extractive', ?, ?)",
        [id, startAt, startAt + 7 * DAY, hash, startAt]
      );
    for (let i = 0; i < 4; i++) {
      const start = now - 7 * DAY - i * 61_000 - 123;
      await insert(`legacy-${i}`, start, `week:${start}`);
    }
    const lastWeek = weekBounds(now - 7 * DAY).startAt;
    await insert('kept', lastWeek, `week:${lastWeek}:0badf00d`);

    await builder.buildWeeklyRollup();
    const ids = (await rollupRows('week')).map((r) => r.id);
    expect(ids.filter((id) => id.startsWith('legacy-'))).toEqual([]);
    expect(ids).toContain('kept');
    expect(ids).toHaveLength(2);
  });

  it('is deterministic without a provider', async () => {
    await seed(db, ['reading', 'home']);
    const other = await freshDb();
    await seed(other.db, ['reading', 'home']);
    const a = await builder.buildWeeklyRollup();
    const b = await new RollupBuilder(other.adapter).buildWeeklyRollup();
    expect(a.text).toBe(b.text);
    expect(a.topics).toEqual(b.topics);
    expect(a.source).toBe('extractive');
  });

  it('only uses the AI provider for the weekly rollup when AI is enabled', async () => {
    await seed(db, ['reading']);
    let calls = 0;
    const provider = {
      id: 'mock' as const,
      async complete() {
        calls++;
        return 'A warm AI summary.';
      },
    };

    const staticEngine = new DefaultReflectionEngine(adapter, provider as any, { aiEnabled: false });
    const [plain] = await staticEngine.getRollups('week');
    expect(calls).toBe(0);
    expect(plain.source).toBe('extractive');

    const aiEngine = new DefaultReflectionEngine(adapter, provider as any, { aiEnabled: true });
    const [reworded] = await aiEngine.getRollups('week');
    expect(reworded.source).toBe('llm');
    expect(reworded.text).toBe('A warm AI summary.');
    await aiEngine.getRollups('week');
    expect(calls).toBe(1);

    // Turning AI off again gives the static text back
    const [back] = await staticEngine.getRollups('week');
    expect(back.text).toBe(plain.text);
    expect(await rollupRows('week')).toHaveLength(1);
  });
});
