import { describe, it, expect, beforeEach } from 'vitest';
import { MemoryStorageAdapter, HecateDatabase } from '@hecate/storage';
import { getOpenLoops } from '../src/signals/loops';

describe('open loops', () => {
  let adapter: MemoryStorageAdapter;
  let db: HecateDatabase;
  const now = new Date(2026, 11, 16, 10, 0, 0).getTime();

  beforeEach(async () => {
    mine.clear();
    adapter = new MemoryStorageAdapter();
    await adapter.init();
    db = await HecateDatabase.create(adapter);
  });

  const withDue = async (content: string, value: string) => {
    const node = await db.nodes.create({ content });
    const due = await db.tags.createFieldDef(`Due ${content}`, { type: 'date' });
    await db.tags.addFieldToNode(node.id, due.id, value);
    mine.add(node.id);
    return node;
  };
  // Only the nodes a test made: the starter workspace has items of its own
  const mine = new Set<string>();
  const overdueIds = async () =>
    (await getOpenLoops(adapter, now))
      .filter((l) => l.reason === 'overdue' && mine.has(l.id))
      .map((l) => [l.id, l.dueIso]);

  it('finds a passed due date in a field, plain or as a date link', async () => {
    const plain = await withDue('Send the invoice', '2026-12-10');
    const linked = await withDue('Renew the passport', '[[date:2026-12-12]]');
    await withDue('Book the venue', '2026-12-20');
    await withDue('Untouched', '');
    const found = await overdueIds();
    expect(found).toContainEqual([plain.id, '2026-12-10']);
    expect(found).toContainEqual([linked.id, '2026-12-12']);
    expect(found).toHaveLength(2);
  });

  it('ignores done nodes and deleted fields', async () => {
    const done = await withDue('Already sent', '2026-12-01');
    await adapter.execute('UPDATE node SET done_at = ? WHERE id = ?', [now, done.id]);
    const gone = await withDue('Field removed', '2026-12-01');
    await adapter.execute("UPDATE node SET deleted_at = ? WHERE parent_id = ? AND kind = 'field'", [now, gone.id]);
    expect(await overdueIds()).toEqual([]);
  });

  it('counts a date in the text once, ahead of any field', async () => {
    const node = await withDue('Pay rent [[date:2026-12-05]]', '2026-12-01');
    const found = await overdueIds();
    expect(found).toEqual([[node.id, '2026-12-05']]);
  });

  it('runs one query for field values, however many nodes there are', async () => {
    for (let i = 0; i < 40; i++) await db.nodes.create({ content: `Note ${i}` });
    let queries = 0;
    const orig = adapter.query.bind(adapter);
    (adapter as any).query = (sql: string, params?: unknown[]) => { queries++; return orig(sql, params as any); };
    await getOpenLoops(adapter, now);
    expect(queries).toBe(2);
  });
});
