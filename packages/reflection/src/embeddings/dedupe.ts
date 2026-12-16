/** Groups items that say the same thing in different words. */

import { dot } from './math';

/**
 * Cosine at or above which two task texts count as the same task
 * (all-MiniLM-L6-v2; see docs/local-model-evaluation.md for the sweep). Set
 * high on purpose: wrongly merging two tasks hides one of them, which is
 * worse than showing the same task twice.
 */
export const DUPLICATE_THRESHOLD = 0.75;

/**
 * Single-link grouping: items joined by any chain of pairs at or above
 * `threshold` end up together. Groups keep input order; the first member
 * is the one to keep.
 */
export function groupDuplicates<T>(items: T[], vecOf: (item: T) => Float32Array, threshold = DUPLICATE_THRESHOLD): T[][] {
  const parent = items.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const vecs = items.map(vecOf);
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      if (dot(vecs[i], vecs[j]) >= threshold) {
        const a = find(i);
        const b = find(j);
        if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
      }
    }
  }
  const groups = new Map<number, T[]>();
  items.forEach((item, i) => {
    const root = find(i);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root)!.push(item);
  });
  return [...groups.values()];
}
