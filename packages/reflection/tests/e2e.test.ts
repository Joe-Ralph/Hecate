import { describe, it, expect } from 'vitest';
import { MemoryStorageAdapter, HecateDatabase } from '@hecate/storage';
import { formatDate } from '@hecate/core';
import { DefaultReflectionEngine } from '../src/engine';
import { SeededRNG } from '../src/scoring/bandit';
import { detectAction } from '../src/text/actions';
import { EVAL_NOTES } from './fixtures/evalNotes';

/**
 * The whole static pipeline on the shared evaluation notes, with no AI
 * provider at all: notes in, cards and real task nodes out, feedback
 * respected, summaries stable.
 */
describe('static reflection engine, end to end on the shared notes', () => {
  it('finds to-dos, creates tasks, obeys a dislike for good and keeps one weekly rollup', async () => {
    const adapter = new MemoryStorageAdapter();
    await adapter.init();
    const db = await HecateDatabase.create(adapter);

    const idByNote = new Map<string, string>();
    for (const note of EVAL_NOTES) {
      const node = await db.nodes.create({ content: note.text });
      idByNote.set(node.id, note.id);
    }

    const engine = new DefaultReflectionEngine(adapter, undefined, undefined, new SeededRNG(42));
    let changedEvents = 0;
    engine.on('changed', () => changedEvents++);

    // 1. Action items become visible reflections
    const first = await engine.refresh();
    const items = first.filter((r) => r.kind === 'action_item');
    expect(items.length).toBeGreaterThanOrEqual(1);
    expect(changedEvents).toBeGreaterThan(0);
    for (const item of items) {
      const evalNote = EVAL_NOTES.find((n) => n.id === idByNote.get(item.sourceNodeIds[0]))!;
      expect(evalNote.isTask, `${evalNote.id} shown as a task`).toBe(true);
      expect(item.title).toBe(detectAction(evalNote.text)!.title);
      expect(item.wording).toBe('template');
    }

    // 2. Task nodes sit under today's day node with the task tag
    const day = await db.nodes.getOrCreateDayNode(formatDate(new Date()));
    const created = items.filter((r) => r.savedNodeId);
    expect(created.length).toBeGreaterThanOrEqual(1);
    const children = await db.nodes.getChildren(day.id);
    expect(children.map((c) => c.id).sort()).toEqual(created.map((r) => r.savedNodeId!).sort());
    for (const item of created) {
      const node = children.find((c) => c.id === item.savedNodeId)!;
      expect(node.kind).toBe('content');
      expect(node.content).toBe(`${item.title} [[node:${item.sourceNodeIds[0]}]]`);
      expect((await db.tags.getTagsForNode(node.id)).map((t) => t.content)).toContain('task');
    }

    // 3. A dislike trashes the node…
    const disliked = created[0];
    await engine.act(disliked.id, { type: 'skip', reason: 'not_relevant' });
    const trashed = (await adapter.query<any>('SELECT deleted_at FROM node WHERE id = ?', [disliked.savedNodeId]))[0];
    expect(trashed.deleted_at).not.toBeNull();
    expect((await db.nodes.getChildren(day.id)).some((c) => c.id === disliked.savedNodeId)).toBe(false);

    // …and the item never returns, while other to-dos keep arriving
    const seenTitles = new Set<string>();
    for (let i = 0; i < 12; i++) {
      const visible = await engine.refresh();
      for (const r of visible.filter((v) => v.kind === 'action_item')) {
        expect(r.sourceNodeIds[0]).not.toBe(disliked.sourceNodeIds[0]);
        expect(r.title).not.toBe(disliked.title);
        seenTitles.add(r.title);
      }
    }
    expect(seenTitles.size).toBeGreaterThan(0);
    const everShown = await adapter.query<any>(
      "SELECT id FROM reflection WHERE kind = 'action_item' AND source_node_ids = ?",
      [JSON.stringify(disliked.sourceNodeIds)]
    );
    expect(everShown).toHaveLength(1);

    // Every task node the engine ever created came from a note labelled as a task,
    // at most three per day, never the same note twice
    const saved = await adapter.query<any>(
      "SELECT source_node_ids, saved_node_id FROM reflection WHERE kind = 'action_item' AND saved_node_id IS NOT NULL"
    );
    expect(saved.length).toBeLessThanOrEqual(3);
    const sources = saved.map((s) => JSON.parse(s.source_node_ids)[0]);
    expect(new Set(sources).size).toBe(sources.length);
    for (const src of sources) expect(EVAL_NOTES.find((n) => n.id === idByNote.get(src))!.isTask).toBe(true);

    // 4. The weekly rollup stays a single row and talks about the notes
    for (let i = 0; i < 6; i++) await engine.getRollups('week');
    const weekly = await adapter.query<any>("SELECT * FROM rollup WHERE period = 'week'");
    expect(weekly).toHaveLength(1);
    expect(weekly[0].source).toBe('extractive');
    expect(weekly[0].text).toMatch(/^This week you worked on \d+ notes, mostly about /);
    expect(weekly[0].text).toContain('“');
    for (let i = 0; i < 3; i++) await engine.getRollups('day');
    expect(await adapter.query<any>("SELECT id FROM rollup WHERE period = 'day'")).toHaveLength(1);

    // No node of an invalid kind was written anywhere along the way
    const invalid = await adapter.query<any>(
      "SELECT id FROM node WHERE kind NOT IN ('content','field','fieldValue','tagDef','fieldDef','search','day','workspace')"
    );
    expect(invalid).toHaveLength(0);
  });
});
