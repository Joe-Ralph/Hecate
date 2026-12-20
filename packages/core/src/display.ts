/**
 * Plain, readable text for a node's content, for places that show a name
 * rather than an editor: graph labels, breadcrumbs, recents, search results,
 * table and card titles. References read as the referenced note's name,
 * dates as "Fri 18 Dec", tags as "#name". Nothing here touches storage.
 */

const NODE_REF = /\[\[node:([A-Za-z0-9_-]+)\]\]/g;
const TAG_REF = /#\[\[tag:([A-Za-z0-9_-]+)\]\]/g;
const DATE_REF = /\[\[date:(\d{4}-\d{2}-\d{2})\]\]/g;
/** An unresolved title link, as typed: [[Some title]] */
const TITLE_LINK = /\[\[([^\]:][^\]]*)\]\]/g;

/** Ids of every [[node:...]] and #[[tag:...]] reference in the given texts. */
export function referencedIdsIn(texts: Array<string | null | undefined>): string[] {
  const ids = new Set<string>();
  for (const t of texts) {
    if (!t) continue;
    for (const m of t.matchAll(NODE_REF)) ids.add(m[1]);
    for (const m of t.matchAll(TAG_REF)) ids.add(m[1]);
  }
  return Array.from(ids);
}

/** "Fri 18 Dec", with the year when it isn't this year. */
export function formatDateToken(iso: string, now: Date = new Date()): string {
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
}

function stripMarkup(text: string): string {
  return text
    .replace(/<[^>]+>/g, '')
    .replace(/\*\*|__|\^\^|`/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Content as a person reads it. `titleOf(id)` returns the raw content of a
 * referenced node; its own references are resolved one level deep and any
 * deeper ones are dropped, so a chain of references never loops.
 */
export function displayText(
  content: string | null | undefined,
  titleOf: (id: string) => string | null | undefined = () => null,
  depth = 0
): string {
  if (!content) return '';
  const resolve = (id: string, fallback: string) => {
    const raw = titleOf(id);
    if (raw == null) return fallback;
    const text = depth < 1 ? displayText(raw, titleOf, depth + 1) : stripMarkup(raw.replace(/\[\[[^\]]*\]\]/g, '…'));
    return text || 'Untitled';
  };
  const out = content
    .replace(TAG_REF, (_, id) => `#${resolve(id, 'tag')}`)
    .replace(NODE_REF, (_, id) => resolve(id, 'a deleted note'))
    .replace(DATE_REF, (_, iso) => formatDateToken(iso))
    .replace(TITLE_LINK, (_, title) => title);
  return stripMarkup(out);
}
