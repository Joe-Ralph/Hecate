/**
 * Rule-based detection of things-to-do written inside ordinary notes.
 * English only. Each rule has a name so feedback can be learned per rule.
 */

import { plainText, tokenize } from './tokens';

export type ActionRule = 'checkbox' | 'marker' | 'obligation' | 'intention' | 'imperative' | 'question';

export interface ActionItem {
  /** The task, phrased as an instruction. */
  title: string;
  rule: ActionRule;
  /** 0..1: how sure the rule is that this note asks for something to be done. */
  confidence: number;
  hasDeadline: boolean;
}

const MAX_LENGTH = 240;
const MAX_TITLE = 90;

const MARKER = /^(?:todo|to-do|to do|action item|action|follow[- ]?up|reminder|next step|next action)\s*[:\-–—]\s*(.+)$/i;

const STRONG_OBLIGATION =
  /\b(need(?:s)? to|have to|has to|must|got to|gotta|remember to|don['’]?t forget to|do not forget to|make sure to|be sure to)\s+(.+)$/i;
const WEAK_OBLIGATION = /\b(should|ought to)\s+(.+)$/i;
const INTENTION = /\b(want to|wanna|plan to|planning to|going to|intend to|hoping to|would like to)\s+(.+)$/i;

/** Words that may stand before "need to" when the writer is the one who has to act. */
const OWN_SUBJECT = /^(?:(?:and|also|then|so|but|ok|okay)\s+)*(?:i|we|i['’]ll|we['’]ll)?(?:\s+(?:also|still|really|just|will|do|did))*$/i;

const NOT_A_TASK = /\b(?:should|could|would|might|must)(?:n['’]?t)? have\b|\b(?:shouldn['’]?t|should not|must not|mustn['’]?t)\b/i;

const DEADLINE =
  /\b(?:today|tonight|tomorrow|asap|urgent|urgently|this (?:week|weekend|month)|next (?:week|month)|by (?:mon|tues?|wed(?:nes)?|thur?s?|fri|sat(?:ur)?|sun)(?:day)?|by (?:eod|end of|the end of|noon|tonight|tomorrow|next|\d)|before (?:mon|tues?|wed(?:nes)?|thur?s?|fri|sat(?:ur)?|sun)(?:day)?|due)\b/i;

const ACTION_VERBS = new Set(
  (
    'add apply arrange ask assemble backup bake book bring build buy call cancel change check clean clear collect ' +
    'compare complete confirm contact cook create decide deliver deploy design discuss do donate download draft email ' +
    'file fill find finish fix follow get give install invite join learn look mail measure meet message migrate move ' +
    'order organise organize pack paint pay phone pick plan post practice practise prepare print publish read record ' +
    'register remind remove renew repair replace reply research reschedule reserve return review schedule sell send ' +
    'set setup share ship sign sort start submit switch take talk test text tidy track try update upgrade upload visit ' +
    'wash water watch write'
  ).split(' ')
);

/** Verbs that are just as often nouns at the start of a note title ("Book notes", "Plan for Q3"). */
const NOUN_LIKE = new Set(
  'book plan review design research record report test text email call order schedule change practice practise post file mail message water watch look set start track sort share move sign print update contact draft'.split(
    ' '
  )
);
const NOUN_FOLLOWERS = new Set(
  'notes note of for on about review reviews summary list lists club idea ideas log logs plan plans log draft outline overview from and or vs with by in at is was were are'.split(
    ' '
  )
);

function tidyTitle(raw: string): string {
  let t = raw.replace(/\s+/g, ' ').trim();
  // Keep only the first sentence
  const stop = t.search(/[.!?](?:\s|$)/);
  if (stop > 0) t = t.slice(0, stop);
  t = t.replace(/[\s,;:\-–—]+$/, '');
  if (t.length > MAX_TITLE) t = `${t.slice(0, MAX_TITLE - 1).trimEnd()}…`;
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** The task a note asks for, or null when the note is not asking for anything. */
export function detectAction(content: string): ActionItem | null {
  const hasDate = /\[\[date:/.test(content);
  let text = plainText(content);

  const box = text.match(/^\[( |x|X)?\]\s*(.+)$/);
  if (box) {
    if (box[1] && box[1].toLowerCase() === 'x') return null;
    text = box[2];
  }

  if (text.length < 6 || text.length > MAX_LENGTH || !/[a-z]/i.test(text)) return null;
  if (NOT_A_TASK.test(text)) return null;

  const hasDeadline = hasDate || DEADLINE.test(text);
  const finish = (title: string, rule: ActionRule, confidence: number): ActionItem | null => {
    const tidy = tidyTitle(title);
    if (tidy.length < 4 || tokenize(tidy).length === 0) return null;
    return { title: tidy, rule, confidence: Math.min(1, confidence + (hasDeadline ? 0.1 : 0)), hasDeadline };
  };

  if (box) return finish(text, 'checkbox', 0.9);

  const marker = text.match(MARKER);
  if (marker) return finish(marker[1], 'marker', 0.9);

  if (/\?\s*$/.test(text)) {
    return text.split(/\s+/).length >= 3 ? finish(`Find an answer: ${text}`, 'question', 0.4) : null;
  }

  for (const [pattern, rule, confidence] of [
    [STRONG_OBLIGATION, 'obligation', 0.8],
    [WEAK_OBLIGATION, 'obligation', 0.65],
    [INTENTION, 'intention', 0.5],
  ] as Array<[RegExp, ActionRule, number]>) {
    const m = text.match(pattern);
    if (!m || m.index === undefined) continue;
    const subject = text.slice(0, m.index).trim();
    if (OWN_SUBJECT.test(subject)) return finish(m[2], rule, confidence);
    // Someone else has to act ("Maya needs to send the files"): keep the
    // whole sentence, since rewriting it would change who does what.
    return finish(text, rule, confidence - 0.25);
  }

  const [first, second] = text.toLowerCase().split(/\s+/);
  const verb = first.replace(/[^a-z]/g, '');
  if (second && ACTION_VERBS.has(verb)) {
    if (NOUN_LIKE.has(verb) && NOUN_FOLLOWERS.has(second.replace(/[^a-z]/g, ''))) return null;
    return finish(text, 'imperative', 0.65);
  }

  return null;
}

/**
 * Order-independent fingerprint of a task's wording, so the same task
 * written in two notes is recognised as one.
 */
export function actionSignature(title: string): string {
  return [...new Set(tokenize(title.replace(/^Find an answer:\s*/i, '')))].sort().join(' ');
}
