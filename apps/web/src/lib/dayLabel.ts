/** "2026-12-20" → "Sun 20 Dec". Anything that is not a plain ISO date is returned as is. */
export function dayLabel(content: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(content.trim());
  if (!m) return content;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

/** What a list should show for a node: day notes read as dates. */
export function nodeLabel(node: { kind?: string; content: string }, text: string): string {
  return node.kind === 'day' ? dayLabel(node.content) : text;
}
