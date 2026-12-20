/** Reads the raw titles of referenced notes, for display text. No store import, so anything can use it. */

import { referencedIdsIn } from '@hecate/core';

export type Adapter = { query<T = any>(sql: string, params?: any[]): Promise<T[]> };

/** Raw content for the given ids and for the notes those reference (one level). */
export async function loadReferencedTitles(adapter: Adapter, contents: Array<string | null | undefined>): Promise<Map<string, string>> {
  const titles = new Map<string, string>();
  let ids = referencedIdsIn(contents);
  for (let level = 0; level < 2 && ids.length > 0; level++) {
    const missing = ids.filter((id) => !titles.has(id));
    if (missing.length === 0) break;
    for (let i = 0; i < missing.length; i += 400) {
      const chunk = missing.slice(i, i + 400);
      const rows = await adapter.query<{ id: string; content: string }>(
        `SELECT id, content FROM node WHERE id IN (${chunk.map(() => '?').join(',')})`,
        chunk
      );
      for (const r of rows) titles.set(r.id, r.content || '');
    }
    ids = referencedIdsIn(missing.map((id) => titles.get(id)));
  }
  return titles;
}

