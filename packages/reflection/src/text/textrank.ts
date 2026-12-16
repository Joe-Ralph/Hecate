/**
 * TextRank (Mihalcea & Tarau, 2004): PageRank over a graph whose nodes are
 * texts and whose edges are weighted by shared vocabulary. A text that many
 * other texts resemble is central to what the collection says.
 */

import { tokenize } from './tokens';

const DAMPING = 0.85;
const MAX_ITERATIONS = 40;
const TOLERANCE = 1e-5;

/**
 * Centrality score per text, in input order (scores sum to about 1).
 * Texts with fewer than two content words get no edges and score lowest.
 */
export function textRank(texts: string[]): number[] {
  const n = texts.length;
  if (n === 0) return [];
  const tokenSets = texts.map((t) => new Set(tokenize(t)));

  // Inverted index: only pairs that share a term need comparing
  const postings = new Map<string, number[]>();
  tokenSets.forEach((set, i) => {
    if (set.size < 2) return;
    for (const term of set) {
      if (!postings.has(term)) postings.set(term, []);
      postings.get(term)!.push(i);
    }
  });

  const shared: Map<number, number>[] = texts.map(() => new Map());
  for (const docs of postings.values()) {
    // A term in a large share of all texts says little about any one of them
    if (docs.length > Math.max(20, n * 0.5)) continue;
    for (let a = 0; a < docs.length; a++) {
      for (let b = a + 1; b < docs.length; b++) {
        shared[docs[a]].set(docs[b], (shared[docs[a]].get(docs[b]) || 0) + 1);
      }
    }
  }

  const neighbours: number[][] = texts.map(() => []);
  const weights: number[][] = texts.map(() => []);
  const outWeight = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    for (const [j, overlap] of shared[i]) {
      // Original TextRank similarity: overlap normalised by both lengths
      const w = overlap / (Math.log(1 + tokenSets[i].size) + Math.log(1 + tokenSets[j].size));
      neighbours[i].push(j);
      weights[i].push(w);
      neighbours[j].push(i);
      weights[j].push(w);
      outWeight[i] += w;
      outWeight[j] += w;
    }
  }

  let rank = new Array<number>(n).fill(1 / n);
  for (let iter = 0; iter < MAX_ITERATIONS; iter++) {
    const next = new Array<number>(n).fill((1 - DAMPING) / n);
    for (let i = 0; i < n; i++) {
      if (outWeight[i] === 0) continue;
      const share = (DAMPING * rank[i]) / outWeight[i];
      for (let e = 0; e < neighbours[i].length; e++) next[neighbours[i][e]] += share * weights[i][e];
    }
    let change = 0;
    for (let i = 0; i < n; i++) change += Math.abs(next[i] - rank[i]);
    rank = next;
    if (change < TOLERANCE) break;
  }
  return rank;
}

/**
 * Indices of the `count` most central texts, skipping any that mostly repeat
 * a text already chosen, so the picks cover different points. May return
 * fewer than `count`.
 */
export function topRanked(texts: string[], count: number): number[] {
  const rank = textRank(texts);
  // A text nothing else resembles keeps only the baseline score; it is an
  // aside, not a highlight, unless no text is connected to any other.
  const baseline = (1 - DAMPING) / Math.max(1, texts.length);
  const connected = rank.map((r) => r > baseline + 1e-9);
  const anyConnected = connected.some(Boolean);
  const order = rank
    .map((_, i) => i)
    .filter((i) => !anyConnected || connected[i])
    .sort((a, b) => rank[b] - rank[a] || a - b);
  const chosen: number[] = [];
  const chosenTokens: Set<string>[] = [];
  for (const i of order) {
    if (chosen.length >= count) break;
    const tokens = new Set(tokenize(texts[i]));
    if (tokens.size < 2) continue;
    const repeats = chosenTokens.some((other) => {
      let overlap = 0;
      for (const t of tokens) if (other.has(t)) overlap++;
      return overlap / Math.min(tokens.size, other.size) > 0.6;
    });
    if (repeats) continue;
    chosen.push(i);
    chosenTokens.push(tokens);
  }
  return chosen;
}
