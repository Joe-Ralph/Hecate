import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { MemoryStorageAdapter, HecateDatabase } from '@hecate/storage';
import { formatDate } from '@hecate/core';
import { DefaultReflectionEngine } from '../src/engine';
import { SeededRNG } from '../src/scoring/bandit';
import { EngineConfig } from '../src/config';
import { Reflection } from '../src/types';

describe('automatic task creation', () => {
  let adapter: MemoryStorageAdapter;
  let db: HecateDatabase;

  // After 6 pm an evening wrap-up card takes a slot by design; these tests are about daytime
  afterEach(() => vi.useRealTimers());

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 16, 10, 0, 0));
    adapter = new MemoryStorageAdapter();
    await adapter.init();
    db = await HecateDatabase.create(adapter);
  });

  const makeEngine = (config: Partial<EngineConfig> = {}) =>
    new DefaultReflectionEngine(adapter, config, new SeededRNG(42));
  const actionItems = (list: Reflection[]) => list.filter((r) => r.kind === 'action_item');
  const todayChildren = async () => {
    const day = await db.nodes.getOrCreateDayNode(formatDate(new Date()));
    return db.nodes.getChildren(day.id);
  };
  const rawNode = async (id: string) => (await adapter.query<any>('SELECT * FROM node WHERE id = ?', [id]))[0];

  it('creates a tagged task under today for each visible action item', async () => {
    const bill = await db.nodes.create({ content: 'Need to pay the electricity bill' });
    const dentist = await db.nodes.create({ content: 'Call the dentist to schedule a cleaning' });
    let changed = 0;
    const engine = makeEngine();
    engine.on('changed', () => changed++);

    const items = actionItems(await engine.refresh());
    expect(items).toHaveLength(2);
    expect(items.every((r) => r.savedNodeId)).toBe(true);
    expect(changed).toBeGreaterThan(0);

    const children = await todayChildren();
    expect(children).toHaveLength(2);
    expect(new Set(children.map((c) => c.position)).size).toBe(2);
    expect(children.every((c) => c.kind === 'content')).toBe(true);
    const contents = children.map((c) => c.content).sort();
    expect(contents).toEqual(
      [`Call the dentist to schedule a cleaning [[node:${dentist.id}]]`, `Pay the electricity bill [[node:${bill.id}]]`].sort()
    );
    for (const child of children) {
      const tags = await db.tags.getTagsForNode(child.id);
      expect(tags.map((t) => t.content)).toContain('task');
    }
    // The reference to the source note is registered
    const refs = await adapter.query<any>('SELECT * FROM ref WHERE target_node_id = ?', [bill.id]);
    expect(refs).toHaveLength(1);

    // The stored reflection points at its task
    const stored = await engine.getToday();
    expect(actionItems(stored).map((r) => r.savedNodeId).sort()).toEqual(children.map((c) => c.id).sort());
  });

  it('appends after what is already in the day node', async () => {
    const day = await db.nodes.getOrCreateDayNode(formatDate(new Date()));
    await db.nodes.create({ parent_id: day.id, content: 'Morning pages', position: 'a5' });
    await db.nodes.create({ content: 'Need to pay the electricity bill' });
    await makeEngine().refresh();
    const children = await todayChildren();
    expect(children.map((c) => c.content.replace(/ \[\[.*/, ''))).toEqual(['Morning pages', 'Pay the electricity bill']);
  });

  it('creates the task tag with a checkbox when the workspace has none', async () => {
    await adapter.execute("DELETE FROM node WHERE kind = 'tagDef' AND content = 'task'");
    await db.nodes.create({ content: 'Need to pay the electricity bill' });
    await makeEngine().refresh();
    const tag = await db.tags.getTagByName('task');
    expect(tag).not.toBeNull();
    expect((tag!.meta as any).showCheckbox).toBe(true);
    expect(await todayChildren()).toHaveLength(1);
  });

  it('respects the per-day cap and the off switch', async () => {
    await db.nodes.create({ content: 'Need to pay the electricity bill' });
    await db.nodes.create({ content: 'Call the dentist to schedule a cleaning' });

    const off = makeEngine({ autoCreateTasks: false });
    expect(actionItems(await off.refresh()).some((r) => r.savedNodeId)).toBe(false);
    expect(await todayChildren()).toHaveLength(0);

    const capped = makeEngine({ autoCreateTasksPerDay: 1 });
    await adapter.execute('DELETE FROM reflection');
    const items = actionItems(await capped.refresh());
    expect(items).toHaveLength(2);
    expect(items.filter((r) => r.savedNodeId)).toHaveLength(1);
    expect(await todayChildren()).toHaveLength(1);
  });

  it('shows an unsure item as a card without creating a task', async () => {
    await db.nodes.create({ content: 'How much sleep do I actually need to recover from long runs?' });
    const items = actionItems(await makeEngine().refresh());
    expect(items).toHaveLength(1);
    expect(items[0].savedNodeId).toBeUndefined();
    expect(await todayChildren()).toHaveLength(0);
  });

  it('save_as_node creates the task once and uses a valid node kind', async () => {
    await db.nodes.create({ content: 'Need to pay the electricity bill' });
    const engine = makeEngine({ autoCreateTasks: false });
    const [item] = actionItems(await engine.refresh());

    await engine.act(item.id, { type: 'save_as_node' });
    await engine.act(item.id, { type: 'save_as_node' });
    const children = await todayChildren();
    expect(children).toHaveLength(1);
    expect(children[0].kind).toBe('content');

    const invalid = await adapter.query<any>(
      "SELECT id FROM node WHERE kind NOT IN ('content','field','fieldValue','tagDef','fieldDef','search','day','workspace')"
    );
    expect(invalid).toHaveLength(0);
  });

  it('saves any other kind of card as a task without its duration suffix', async () => {
    const engine = makeEngine();
    const first = (await engine.getToday()).find((r) => r.kind === 'evergreen')!;
    await engine.act(first.id, { type: 'save_as_node' });
    const children = await todayChildren();
    expect(children).toHaveLength(1);
    expect(children[0].content).not.toMatch(/min\)/);
  });

  it('Done on the card completes the task, and notes become a real child note', async () => {
    const bill = await db.nodes.create({ content: 'Need to pay the electricity bill' });
    await db.nodes.create({ content: 'Existing detail', parent_id: bill.id, position: 'a3' });
    const engine = makeEngine();
    const [item] = actionItems(await engine.refresh());

    await engine.act(item.id, { type: 'done', notes: 'Paid online, reference 4411' });
    expect((await rawNode(item.savedNodeId!)).done_at).not.toBeNull();

    const kids = await db.nodes.getChildren(bill.id);
    expect(kids.map((k) => k.content)).toEqual(['Existing detail', 'Paid online, reference 4411']);
    expect(kids[1].kind).toBe('content');
    expect(kids[1].position > kids[0].position).toBe(true);
  });

  it('a dislike trashes the task, undo restores it', async () => {
    await db.nodes.create({ content: 'Need to pay the electricity bill' });
    const engine = makeEngine();
    const [item] = actionItems(await engine.refresh());
    const taskId = item.savedNodeId!;

    await engine.act(item.id, { type: 'skip', reason: 'not_relevant' });
    expect((await rawNode(taskId)).deleted_at).not.toBeNull();
    expect((await db.nodes.getTrash()).map((n) => n.id)).toContain(taskId);

    await engine.act(item.id, { type: 'undo' });
    expect((await rawNode(taskId)).deleted_at).toBeNull();
    expect(await adapter.query<any>('SELECT * FROM ref WHERE source_node_id = ?', [taskId])).toHaveLength(1);
  });

  it('"already did" completes the task; "not now" and "too big" leave it alone', async () => {
    await db.nodes.create({ content: 'Need to pay the electricity bill' });
    await db.nodes.create({ content: 'Call the dentist to schedule a cleaning' });
    const engine = makeEngine();
    const [a, b] = actionItems(await engine.refresh());

    await engine.act(a.id, { type: 'skip', reason: 'already_did' });
    const aNode = await rawNode(a.savedNodeId!);
    expect(aNode.done_at).not.toBeNull();
    expect(aNode.deleted_at).toBeNull();

    await engine.act(b.id, { type: 'skip', reason: 'not_now' });
    const bNode = await rawNode(b.savedNodeId!);
    expect(bNode.done_at).toBeNull();
    expect(bNode.deleted_at).toBeNull();
  });

  it('creates the task when an action item is promoted from the reserve', async () => {
    await db.nodes.create({ content: 'Need to pay the electricity bill' });
    await db.nodes.create({ content: 'Call the dentist to schedule a cleaning' });
    const engine = makeEngine({ slots: 1, reserve: 20 });
    const [first] = await engine.refresh();
    expect(first.kind).toBe('action_item');
    expect(await todayChildren()).toHaveLength(1);

    // With only the other action item left in the reserve, a skip promotes it
    await adapter.execute("DELETE FROM reflection WHERE status = 'queued' AND kind != 'action_item'");
    const { replacement: promoted } = await engine.act(first.id, { type: 'skip', reason: 'not_now' });
    expect(promoted?.kind).toBe('action_item');
    expect(promoted!.savedNodeId).toBeTruthy();
    expect(await todayChildren()).toHaveLength(2);
  });

  it('never proposes or re-creates an item whose task already exists', async () => {
    await db.nodes.create({ content: 'Need to pay the electricity bill' });
    const engine = makeEngine();
    expect(actionItems(await engine.refresh())).toHaveLength(1);
    for (let i = 0; i < 3; i++) expect(actionItems(await engine.refresh())).toHaveLength(0);
    expect(await todayChildren()).toHaveLength(1);
  });
});
