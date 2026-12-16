/**
 * Key phrases by TF-IDF: terms that are frequent in a set of notes but rare
 * across the whole workspace are what that set is "about".
 */

import { termSequence } from './tokens';

export interface Corpus {
  docCount: number;
  /** Number of documents each stem appears in. */
  docFreq: Map<string, number>;
}

export function buildCorpus(texts: string[]): Corpus {
  const docFreq = new Map<string, number>();
  for (const text of texts) {
    const seen = new Set<string>();
    for (const term of termSequence(text)) {
      if (term && !seen.has(term.stem)) {
        seen.add(term.stem);
        docFreq.set(term.stem, (docFreq.get(term.stem) || 0) + 1);
      }
    }
  }
  return { docCount: texts.length, docFreq };
}

export function inverseDocFrequency(corpus: Corpus, stem: string): number {
  return Math.log((1 + corpus.docCount) / (1 + (corpus.docFreq.get(stem) || 0))) + 1;
}

export interface KeyPhrase {
  phrase: string;
  score: number;
  /** Number of the given texts the phrase appears in. */
  count: number;
}

interface Tally {
  stems: string[];
  docs: Set<number>;
  surfaces: Map<string, number>;
}

/**
 * The phrases (one or two words) that best characterise `texts` against
 * `corpus`. A phrase must recur in at least two texts when anything does.
 */
export function keyPhrases(texts: string[], corpus: Corpus, limit = 6): KeyPhrase[] {
  const tallies = new Map<string, Tally>();
  const note = (key: string, stems: string[], surface: string, doc: number) => {
    let t = tallies.get(key);
    if (!t) {
      t = { stems, docs: new Set(), surfaces: new Map() };
      tallies.set(key, t);
    }
    t.docs.add(doc);
    t.surfaces.set(surface, (t.surfaces.get(surface) || 0) + 1);
  };

  texts.forEach((text, doc) => {
    const seq = termSequence(text);
    for (let i = 0; i < seq.length; i++) {
      const a = seq[i];
      if (!a) continue;
      note(a.stem, [a.stem], a.surface, doc);
      const b = seq[i + 1];
      if (b && b.stem !== a.stem) note(`${a.stem} ${b.stem}`, [a.stem, b.stem], `${a.surface} ${b.surface}`, doc);
    }
  });

  const scored: Array<KeyPhrase & { stems: string[] }> = [];
  for (const t of tallies.values()) {
    const idf = t.stems.reduce((sum, s) => sum + inverseDocFrequency(corpus, s), 0) / t.stems.length;
    // Two-word phrases are more specific than either word; favour them when they recur
    const specificity = t.stems.length === 2 ? 1.6 : 1;
    const surface = [...t.surfaces.entries()].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0][0];
    scored.push({ phrase: surface, score: t.docs.size * idf * specificity, count: t.docs.size, stems: t.stems });
  }

  const recurring = scored.filter((s) => s.count >= 2);
  const pool = (recurring.length > 0 ? recurring : scored).sort(
    (x, y) => y.score - x.score || x.phrase.localeCompare(y.phrase)
  );

  // Greedy pick, skipping phrases that only repeat a word already chosen
  const chosen: KeyPhrase[] = [];
  const usedStems = new Set<string>();
  for (const candidate of pool) {
    if (chosen.length >= limit) break;
    if (candidate.stems.some((s) => usedStems.has(s))) continue;
    for (const s of candidate.stems) usedStems.add(s);
    chosen.push({ phrase: candidate.phrase, score: candidate.score, count: candidate.count });
  }
  return chosen;
}
