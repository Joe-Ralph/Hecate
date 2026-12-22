import { StorageAdapter } from '@hecate/storage';
import { formatDate } from '@hecate/core';

export interface OpenLoopItem {
  id: string;
  content: string;
  kind: string;
  dueIso?: string;
  status?: string;
  created_at: number;
  reason: 'overdue' | 'stale_inbox';
}

/**
 * S3 Open Loops (Section 5)
 */
export async function getOpenLoops(adapter: StorageAdapter, now: number = Date.now()): Promise<OpenLoopItem[]> {
  const todayIso = formatDate(new Date(now));
  const sevenDaysAgo = now - 7 * 24 * 60 * 60 * 1000;

  // 1. Overdue actionable items (content matching [[date:YYYY-MM-DD]] or child field value with due date < today)
  const rows = await adapter.query<any>(
    `SELECT n.id, n.content, n.kind, n.created_at, n.meta
     FROM node n
     WHERE n.deleted_at IS NULL AND n.done_at IS NULL AND n.kind != 'field' AND n.kind != 'workspace'`
  );

  // Every field value in one query, instead of one query per node (that was
  // ~3,000 queries and ~7 s per refresh on a large workspace). A value counts
  // as a due date when it starts with YYYY-MM-DD or is a [[date:YYYY-MM-DD]] link.
  const fieldValues = await adapter.query<{ owner: string; content: string }>(
    `SELECT f.parent_id AS owner, fv.content AS content FROM node f
     JOIN node fv ON fv.parent_id = f.id
     WHERE f.kind = 'field' AND f.deleted_at IS NULL AND fv.deleted_at IS NULL`
  );
  const overdueFieldDate = new Map<string, string>();
  for (const fv of fieldValues) {
    if (overdueFieldDate.has(fv.owner)) continue;
    const dueIso = fieldDateIso(fv.content);
    if (dueIso && dueIso < todayIso) overdueFieldDate.set(fv.owner, dueIso);
  }

  const loops: OpenLoopItem[] = [];

  for (const r of rows) {
    const content = r.content || '';
    const dateMatch = content.match(/\[\[date:(\d{4}-\d{2}-\d{2})\]\]/);
    if (dateMatch) {
      const dueIso = dateMatch[1];
      if (dueIso < todayIso) {
        loops.push({
          id: r.id,
          content,
          kind: r.kind,
          dueIso,
          created_at: r.created_at,
          reason: 'overdue',
        });
        continue;
      }
    }

    // A field on the node (such as Due) holds a date that has passed
    const fieldDue = overdueFieldDate.get(r.id);
    if (fieldDue) {
      loops.push({
        id: r.id,
        content,
        kind: r.kind,
        dueIso: fieldDue,
        created_at: r.created_at,
        reason: 'overdue',
      });
    }

    // Check meta or status
    let meta: any = {};
    try {
      meta = r.meta ? JSON.parse(r.meta) : {};
    } catch {}

    if (meta.status?.toLowerCase() === 'inbox' && r.created_at < sevenDaysAgo) {
      loops.push({
        id: r.id,
        content,
        kind: r.kind,
        status: meta.status,
        created_at: r.created_at,
        reason: 'stale_inbox',
      });
    }
  }

  return loops;
}

/** The date a field value holds: "2026-12-20", "2026-12-20 10:00" or "[[date:2026-12-20]]". */
function fieldDateIso(value: string | null | undefined): string | null {
  const v = (value || '').trim();
  const m = v.match(/^(\d{4}-\d{2}-\d{2})/) || v.match(/^\[\[date:(\d{4}-\d{2}-\d{2})\]\]/);
  return m ? m[1] : null;
}
