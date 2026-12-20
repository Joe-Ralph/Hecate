import { describe, it, expect } from 'vitest';
import { loadViewData, isoDateIn, formatDateValue, resolveFieldType } from '../src/components/views/viewData';

type N = { id: string; parent_id: string | null; kind: string; content: string; meta?: any; created_at: number; updated_at: number };
function fakeDb(nodes: N[]) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return {
    nodes: {
      getById: async (id: string) => (byId.get(id) as any) ?? null,
      getChildren: async (id: string) => nodes.filter((n) => n.parent_id === id) as any[],
    },
  };
}
const t = 0;
const node = (id: string, parent_id: string | null, content: string, kind = 'node', meta?: any): N => ({ id, parent_id, kind, content, meta, created_at: t, updated_at: t });

describe('view data shared by list, table, cards and calendar', () => {
  const nodes: N[] = [
    node('due', null, 'Due', 'fieldDef', { type: 'text' }),
    node('status', null, 'Status', 'fieldDef', { type: 'options', options: [{ id: 'i', label: 'Inbox' }, { id: 'd', label: 'Doing' }] }),
    node('prio', null, 'Priority', 'fieldDef', { type: 'options', options: [{ id: 'h', label: 'High' }] }),
    node('day', null, '2026-12-20', 'day'),
    node('a', 'day', 'Task with a due date'),
    node('a-p', 'a', '', 'field', { fieldDefId: 'prio' }),
    node('a-pv', 'a-p', 'High'),
    node('a-due', 'a', '', 'field', { fieldDefId: 'due' }),
    node('a-duev', 'a-due', '[[date:2026-12-23]]'),
    node('a-st', 'a', '', 'field', { fieldDefId: 'status' }),
    node('a-stv', 'a-st', 'Doing'),
    node('b', 'day', 'Plain note written on the day'),
    node('c', 'day', 'Note that names 2026-12-24 in its text'),
  ];

  it('places every note on a date: date field, then its text, then its day note', async () => {
    const data = await loadViewData(fakeDb(nodes), nodes.filter((n) => ['a', 'b', 'c'].includes(n.id)) as any);
    expect(data.dates).toEqual({ a: '2026-12-23', b: '2026-12-20', c: '2026-12-24' });
  });

  it('treats a field called Due as a date and groups cards by Status before other options', async () => {
    const data = await loadViewData(fakeDb(nodes), nodes.filter((n) => n.id === 'a') as any);
    expect(data.dateField?.id).toBe('due');
    expect(data.groupField?.id).toBe('status');
    expect(data.display.a.due).not.toContain('[[date:');
  });

  it('reads and formats stored dates', () => {
    expect(isoDateIn('[[date:2026-12-18]]')).toBe('2026-12-18');
    expect(isoDateIn('nothing here')).toBeNull();
    expect(formatDateValue('plain text')).toBe('plain text');
    expect(resolveFieldType('Start date', 'text', []).type).toBe('date');
  });
});
