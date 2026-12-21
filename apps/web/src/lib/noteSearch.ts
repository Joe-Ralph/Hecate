import { displayText } from '@hecate/core';
import type { HecateDatabase } from '@hecate/storage';
import { loadReferencedTitles } from '../store/titles';
import { dayLabel } from './dayLabel';

export interface NoteOption {
  id: string;
  /** Readable title: links shown as note names, dates as dates. */
  title: string;
  /** Where the note lives, e.g. "Mon 21 Dec". */
  detail?: string;
  tags: string[];
}

/**
 * Notes to offer after [[: only real notes (no fields, tags, options or day
 * notes), with readable titles. With nothing typed, the most recently edited.
 */
export async function searchNoteOptions(
  db: HecateDatabase,
  query: string,
  opts: { excludeId?: string; limit?: number } = {}
): Promise<NoteOption[]> {
  const limit = opts.limit ?? 8;
  const q = query.trim();
  const rows = q
    ? (await db.search.globalSearch(q)).filter((n) => n.kind === 'content')
    : await db.adapter.query<any>(
        `SELECT * FROM node WHERE kind = 'content' AND deleted_at IS NULL AND content != ''
         ORDER BY updated_at DESC LIMIT 40`
      );
  const picked = rows.filter((n: any) => n.id !== opts.excludeId && !n.deleted_at).slice(0, limit * 2);

  const parentIds = [...new Set(picked.map((n: any) => n.parent_id).filter(Boolean))] as string[];
  const parents = parentIds.length
    ? await db.adapter.query<{ id: string; kind: string; content: string }>(
        `SELECT id, kind, content FROM node WHERE id IN (${parentIds.map(() => '?').join(',')})`,
        parentIds
      )
    : [];
  const parentById = new Map(parents.map((p) => [p.id, p]));
  const titles = await loadReferencedTitles(db.adapter as any, [
    ...picked.map((n: any) => n.content),
    ...parents.map((p) => p.content),
  ]);
  const show = (content: string) => displayText(content, (id) => titles.get(id));

  const out: NoteOption[] = [];
  for (const n of picked) {
    const title = show(n.content).trim();
    if (!title) continue;
    const parent = n.parent_id ? parentById.get(n.parent_id) : undefined;
    const tags = (await db.tags.getTagsForNode(n.id)).map((t) => t.content);
    out.push({
      id: n.id,
      title,
      detail: parent ? (parent.kind === 'day' ? dayLabel(parent.content) : show(parent.content)) : undefined,
      tags,
    });
    if (out.length >= limit) break;
  }

  // Titles that start with what was typed come first
  if (q) {
    const lower = q.toLowerCase();
    out.sort((a, b) => Number(b.title.toLowerCase().startsWith(lower)) - Number(a.title.toLowerCase().startsWith(lower)));
  }
  return out;
}
