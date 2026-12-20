import { parseNaturalDate } from '@hecate/core';

const WEEKDAYS = '(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)';
// @today, @tomorrow, @friday, @next friday, @in 3 days, @2026-12-25
const DATE_MENTION = new RegExp(
  `(^|\\s)@((?:next\\s+${WEEKDAYS})|(?:in\\s+\\d+\\s*(?:d|days?))|\\d{4}-\\d{2}-\\d{2}|today|tomorrow|yesterday|${WEEKDAYS})(?=$|[\\s.,;:!?)])`,
  'gi'
);

export interface CaptureLinkResolver {
  /** Id of a note with exactly this title, if there is one. */
  findByTitle: (title: string) => Promise<string | null>;
  /** Makes a note with this title and returns its id. */
  create: (title: string) => Promise<string>;
}

/**
 * Turns what people type in the capture bar into stored markup:
 * "@tomorrow" → [[date:…]], "[[Plan the trip]]" → [[node:…]].
 * An unclosed "[[Title" at the very end counts as a link too.
 */
export async function resolveCaptureText(
  text: string,
  links: CaptureLinkResolver,
  now: Date = new Date()
): Promise<string> {
  let out = text.replace(DATE_MENTION, (whole, lead: string, word: string) => {
    const iso = parseNaturalDate(word.replace(/\s+/g, ' '), now);
    return iso ? `${lead}[[date:${iso}]]` : whole;
  });

  // Close a link left open at the end ("Ask Sam about [[Plan the trip")
  out = out.replace(/\[\[([^\[\]]+)$/, (_m, title: string) => `[[${title.trim()}]]`);

  const titled = [...out.matchAll(/\[\[(?!node:|date:|tag:)([^\[\]]+)\]\]/g)];
  for (const m of titled) {
    const title = m[1].trim();
    if (!title) continue;
    const id = (await links.findByTitle(title)) ?? (await links.create(title));
    out = out.replace(m[0], `[[node:${id}]]`);
  }
  return out;
}
