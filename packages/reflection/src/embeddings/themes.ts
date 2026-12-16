/**
 * Themes: groups of notes that are about the same thing, each named by
 * its key phrases. The grouping uses meaning (embeddings); the name is
 * taken from the notes' own words, so nothing is invented.
 */

import { buildCorpus, keyPhrases, Corpus } from '../text/keyphrases';
import { agglomerativeCluster, centroid, dot } from './math';

export interface ThemeInput {
  id: string;
  text: string;
  vec: Float32Array;
}

export interface Theme {
  /** One or two key phrases, e.g. "deep work · focus". */
  label: string;
  phrases: string[];
  /** Members, the most central note first. */
  nodeIds: string[];
}

export interface ThemeOptions {
  /** Fixed number of groups. When omitted, groups are merged until `minSimilarity`. */
  k?: number;
  minSimilarity?: number;
  /** Groups smaller than this are not reported as themes. */
  minSize?: number;
  /** Word statistics to name themes against. Defaults to the given notes. */
  corpus?: Corpus;
  /** Clustering cost grows fast; only the first `maxNotes` are grouped. */
  maxNotes?: number;
}

/** Average-linkage similarity below which two groups are kept apart (all-MiniLM-L6-v2). */
export const THEME_MIN_SIMILARITY = 0.22;

export function clusterThemes(items: ThemeInput[], opts: ThemeOptions = {}): Theme[] {
  const notes = items.slice(0, opts.maxNotes ?? 300);
  if (notes.length === 0) return [];
  const assignment = agglomerativeCluster(
    notes.map((n) => n.vec),
    opts.k !== undefined ? { k: opts.k } : { minSimilarity: opts.minSimilarity ?? THEME_MIN_SIMILARITY }
  );
  const corpus = opts.corpus ?? buildCorpus(notes.map((n) => n.text));

  const groups = new Map<number, ThemeInput[]>();
  notes.forEach((n, i) => {
    if (!groups.has(assignment[i])) groups.set(assignment[i], []);
    groups.get(assignment[i])!.push(n);
  });

  const themes: Theme[] = [];
  for (const members of groups.values()) {
    if (members.length < (opts.minSize ?? 2)) continue;
    const centre = centroid(members.map((m) => m.vec));
    const ordered = members
      .map((m) => ({ m, s: dot(m.vec, centre) }))
      .sort((a, b) => b.s - a.s || a.m.id.localeCompare(b.m.id))
      .map((x) => x.m);
    const phrases = keyPhrases(
      members.map((m) => m.text),
      corpus,
      3
    ).map((p) => p.phrase);
    themes.push({
      label: phrases.slice(0, 2).join(' · ') || ordered[0].text.slice(0, 40),
      phrases,
      nodeIds: ordered.map((m) => m.id),
    });
  }
  return themes.sort((a, b) => b.nodeIds.length - a.nodeIds.length || a.label.localeCompare(b.label));
}

/** Cluster number per note id, including groups too small to be a theme. */
export function assignThemes(items: ThemeInput[], opts: Pick<ThemeOptions, 'k' | 'minSimilarity'> = {}): Map<string, number> {
  const assignment = agglomerativeCluster(
    items.map((n) => n.vec),
    opts.k !== undefined ? { k: opts.k } : { minSimilarity: opts.minSimilarity ?? THEME_MIN_SIMILARITY }
  );
  return new Map(items.map((n, i) => [n.id, assignment[i]]));
}
