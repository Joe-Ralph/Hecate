/**
 * Turns note content into the text people should see where Hecate shows a
 * name rather than an editor (breadcrumbs, recents, table and card titles,
 * calendar chips, search results): [[node:…]] becomes the note's name,
 * [[date:…]] a readable date. Referenced titles are read in one query and
 * refreshed whenever the workspace changes.
 */

import { useEffect, useMemo, useState } from 'react';
import { displayText, referencedIdsIn } from '@hecate/core';
import { useWorkspaceStore } from './workspaceStore';
import { loadReferencedTitles, Adapter } from './titles';

export { loadReferencedTitles };

export function useDisplayText(contents: Array<string | null | undefined>): (content: string | null | undefined) => string {
  const db = useWorkspaceStore((s) => s.db);
  const version = useWorkspaceStore((s) => s.version);
  const key = referencedIdsIn(contents).sort().join(',');
  const [titles, setTitles] = useState<Map<string, string>>(new Map());

  useEffect(() => {
    if (!db || !key) return;
    let cancelled = false;
    loadReferencedTitles(db.adapter as Adapter, contents).then((t) => {
      if (!cancelled) setTitles(t);
    });
    return () => {
      cancelled = true;
    };
    // `key` stands for the contents' references; re-read when anything changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, key, version]);

  return useMemo(() => (content) => displayText(content, (id) => titles.get(id)), [titles]);
}
