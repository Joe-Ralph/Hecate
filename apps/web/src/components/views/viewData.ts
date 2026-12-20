/**
 * One place that turns a set of nodes into what every panel view needs:
 * field columns with their types, display values, the field to group cards
 * by, and the date each node belongs on in a calendar. The list, table,
 * cards and calendar views all read the same result, so the same notes
 * show up in each of them.
 */

import type { NodeRecord, FieldOption } from '@hecate/core';

type Db = {
  nodes: {
    getById(id: string): Promise<NodeRecord | null>;
    getChildren(id: string): Promise<NodeRecord[]>;
  };
};

export type FieldType = 'text' | 'date' | 'options' | 'number' | 'nodeRef' | string;

export interface ViewColumn {
  id: string;
  name: string;
  fieldDefId: string;
  type: FieldType;
  options: FieldOption[];
}

export interface ViewData {
  columns: ViewColumn[];
  /** nodeId -> fieldDefId -> stored value, as written by setFieldValue */
  raw: Record<string, Record<string, string>>;
  /** nodeId -> fieldDefId -> value as a person reads it (dates formatted) */
  display: Record<string, Record<string, string>>;
  /** The options field cards group by: one named Status first, else the first options field. */
  groupField: ViewColumn | null;
  /** The date field calendars read and write: Due, then Date, then any other date field. */
  dateField: ViewColumn | null;
  /** nodeId -> YYYY-MM-DD, from a date field, a date in the text, or the day note it sits under. */
  dates: Record<string, string>;
}

const ISO_IN_TEXT = /\[\[date:(\d{4}-\d{2}-\d{2})\]\]|\b(\d{4}-\d{2}-\d{2})\b/;

/** The YYYY-MM-DD inside a field value or a note's text, if there is one. */
export function isoDateIn(text: string | null | undefined): string | null {
  if (!text) return null;
  const m = text.match(ISO_IN_TEXT);
  return m ? m[1] || m[2] : null;
}

/** "Fri 18 Dec" for a stored date value; anything else comes back as it was. */
export function formatDateValue(value: string): string {
  const iso = isoDateIn(value);
  if (!iso) return value;
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return value;
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

/**
 * Field type the way the outline row resolves it: a field called Due or
 * Date, or with "date" in its name, is a date even when its definition
 * says text, and an unconfigured Status or Priority gets default options.
 */
export function resolveFieldType(
  name: string,
  type: FieldType,
  options: FieldOption[]
): { type: FieldType; options: FieldOption[] } {
  const lower = name.toLowerCase();
  if (lower === 'due' || lower === 'date' || lower.includes('date')) return { type: 'date', options };
  if (lower === 'status' && options.length === 0) {
    return {
      type: 'options',
      options: [
        { id: 'inbox', label: 'Inbox', color: 'var(--text-muted)' },
        { id: 'doing', label: 'Doing', color: 'var(--blue)' },
        { id: 'done', label: 'Done', color: 'var(--green)' },
      ] as FieldOption[],
    };
  }
  if (lower === 'priority' && options.length === 0) {
    return {
      type: 'options',
      options: [
        { id: 'high', label: 'High', color: 'var(--red)' },
        { id: 'medium', label: 'Medium', color: 'var(--gold)' },
        { id: 'low', label: 'Low', color: 'var(--text-muted)' },
      ] as FieldOption[],
    };
  }
  return { type, options };
}

function pickDateField(cols: ViewColumn[]): ViewColumn | null {
  const dates = cols.filter((c) => c.type === 'date');
  return (
    dates.find((c) => c.name.toLowerCase() === 'due') ||
    dates.find((c) => c.name.toLowerCase() === 'date') ||
    dates[0] ||
    null
  );
}

function pickGroupField(cols: ViewColumn[]): ViewColumn | null {
  const opts = cols.filter((c) => c.type === 'options' && c.options.length > 0);
  return opts.find((c) => c.name.toLowerCase() === 'status') || opts[0] || null;
}

export async function loadViewData(db: Db, nodes: NodeRecord[]): Promise<ViewData> {
  const defs = new Map<string, ViewColumn>();
  const raw: Record<string, Record<string, string>> = {};
  const dayIsoById = new Map<string, string | null>();

  async function dayIsoOf(parentId: string | null | undefined): Promise<string | null> {
    if (!parentId) return null;
    if (dayIsoById.has(parentId)) return dayIsoById.get(parentId)!;
    const parent = await db.nodes.getById(parentId);
    const iso = parent?.kind === 'day' ? isoDateIn(parent.content) : null;
    dayIsoById.set(parentId, iso);
    return iso;
  }

  for (const node of nodes) {
    raw[node.id] = {};
    const kids = await db.nodes.getChildren(node.id);
    for (const f of kids) {
      if (f.kind !== 'field') continue;
      const defId = f.meta?.fieldDefId;
      if (!defId) continue;
      if (!defs.has(defId)) {
        const def = await db.nodes.getById(defId);
        const name = def?.content || 'Field';
        const resolved = resolveFieldType(name, def?.meta?.type || 'text', def?.meta?.options || []);
        defs.set(defId, { id: defId, fieldDefId: defId, name, ...resolved });
      }
      const vals = await db.nodes.getChildren(f.id);
      raw[node.id][defId] = vals[0]?.content || '';
    }
  }

  const columns = Array.from(defs.values());
  const dateField = pickDateField(columns);
  const groupField = pickGroupField(columns);

  const display: Record<string, Record<string, string>> = {};
  const dates: Record<string, string> = {};
  for (const node of nodes) {
    display[node.id] = {};
    for (const col of columns) {
      const v = raw[node.id][col.id] ?? '';
      display[node.id][col.id] = col.type === 'date' ? formatDateValue(v) : v;
    }
    // Where a node sits on a calendar: its own date field, then any other
    // date field, then a date written in its text, then the day note it is under.
    const fromField =
      (dateField && isoDateIn(raw[node.id][dateField.id])) ||
      columns
        .filter((c) => c.type === 'date')
        .map((c) => isoDateIn(raw[node.id][c.id]))
        .find(Boolean) ||
      null;
    const iso =
      fromField ||
      (node.kind === 'day' ? isoDateIn(node.content) : null) ||
      isoDateIn(node.content) ||
      (await dayIsoOf(node.parent_id));
    if (iso) dates[node.id] = iso;
  }

  return { columns, raw, display, groupField, dateField, dates };
}
