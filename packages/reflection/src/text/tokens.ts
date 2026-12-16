/**
 * Text preparation shared by summaries and task detection.
 * Pure functions: no storage, no AI.
 */

const STOPWORD_LIST =
  'a about above after again against all also am an and any are aren as at be because been before being below ' +
  'between both but by can cannot could couldn did didn do does doesn doing don down during each few for from ' +
  'further get got had hadn has hasn have haven having he her here hers herself him himself his how i if in into ' +
  'is isn it its itself just let ll me more most my myself no nor not now of off on once only or other our ours ' +
  'ourselves out over own re same she should shouldn so some such than that the their theirs them themselves then ' +
  'there these they this those through to too under until up ve very was wasn we were weren what when where which ' +
  'while who whom why will with won would wouldn you your yours yourself yourselves ' +
  'need needs must want wants going gonna make makes made thing things really maybe today tomorrow yesterday ' +
  'one two new via per etc still much many lot lots like';

export const STOPWORDS: ReadonlySet<string> = new Set(STOPWORD_LIST.split(' '));

/** Note content with Hecate's inline markup removed, leaving the words a person wrote. */
export function plainText(content: string): string {
  return content
    .replace(/<[^>]+>/g, ' ')
    .replace(/#\[\[tag:[^\]]*\]\]/g, ' ')
    .replace(/\[\[(?:node|date):[^\]]*\]\]/g, ' ')
    .replace(/\[([^\]]+)\]\((?:[^)]+)\)/g, '$1')
    .replace(/\*\*|__|\^\^|`/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Lowercased words in order, punctuation dropped. */
export function words(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9][a-z0-9'’-]*/g) || [];
}

/**
 * Light suffix stripping so "plans", "planned" and "planning" count as one
 * term. Deliberately conservative: it only has to make matching words meet.
 */
export function stem(word: string): string {
  let w = word.replace(/['’]s?$/, '');
  if (w.length > 4 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (w.length > 5 && w.endsWith('sses')) return w.slice(0, -2);
  if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us')) w = w.slice(0, -1);
  // "planning" → "plann" → "plan"
  if (w.length > 3 && w[w.length - 1] === w[w.length - 2] && !/[aeiouls]/.test(w[w.length - 1])) {
    w = w.slice(0, -1);
  }
  return w;
}

const isContentWord = (w: string) => w.length >= 3 && !STOPWORDS.has(w) && !/^\d+$/.test(w);

/** Stemmed content words of a text (stopwords, numbers and very short words removed). */
export function tokenize(text: string): string[] {
  return words(text).filter(isContentWord).map(stem);
}

export interface Term {
  stem: string;
  surface: string;
}

/**
 * Content words in order, with `null` wherever a stopword or sentence break
 * sat between them, so callers can tell which words were truly adjacent.
 */
export function termSequence(text: string): Array<Term | null> {
  const out: Array<Term | null> = [];
  for (const chunk of text.toLowerCase().split(/[.!?;:,()"“”\n]+/)) {
    for (const w of words(chunk)) {
      out.push(isContentWord(w) ? { stem: stem(w), surface: w.replace(/['’]s$/, '') } : null);
    }
    out.push(null);
  }
  return out;
}
