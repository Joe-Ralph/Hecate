/** Vector helpers for embeddings. Pure and deterministic. */

export function dot(a: Float32Array, b: Float32Array): number {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) s += a[i] * b[i];
  return s;
}

/** Scales `v` in place to unit length and returns it. A zero vector stays zero. */
export function normalize(v: Float32Array): Float32Array {
  const len = Math.sqrt(dot(v, v));
  if (len > 0) for (let i = 0; i < v.length; i++) v[i] /= len;
  return v;
}

/** Cosine similarity. For the unit vectors an Embedder returns this equals the dot product. */
export function cosine(a: Float32Array, b: Float32Array): number {
  const d = Math.sqrt(dot(a, a) * dot(b, b));
  return d === 0 ? 0 : dot(a, b) / d;
}

/** Normalised mean of the vectors (the "average meaning" of a group). */
export function centroid(vectors: Float32Array[]): Float32Array {
  if (vectors.length === 0) return new Float32Array(0);
  const c = new Float32Array(vectors[0].length);
  for (const v of vectors) for (let i = 0; i < c.length; i++) c[i] += v[i];
  return normalize(c);
}

/** Index and similarity of the centroid closest to `v`. */
export function nearestCentroid(v: Float32Array, centroids: Float32Array[]): { index: number; similarity: number } {
  let index = -1;
  let similarity = -Infinity;
  centroids.forEach((c, i) => {
    const s = cosine(v, c);
    if (s > similarity) {
      similarity = s;
      index = i;
    }
  });
  return { index, similarity };
}

/** Mean of the `k` highest similarities between `v` and `examples`. */
export function topKMeanSimilarity(v: Float32Array, examples: Float32Array[], k = 3): number {
  if (examples.length === 0) return 0;
  const sims = examples.map((e) => cosine(v, e)).sort((a, b) => b - a);
  const top = sims.slice(0, Math.min(k, sims.length));
  return top.reduce((s, x) => s + x, 0) / top.length;
}

export interface ClusterOptions {
  /** Stop when this many clusters remain. */
  k?: number;
  /** Stop when the two closest clusters are less similar than this (average linkage). */
  minSimilarity?: number;
}

/**
 * Average-linkage agglomerative clustering on cosine similarity.
 * Deterministic: no random start, ties resolved by lowest index. Returns a
 * cluster number per input, numbered by first appearance. O(n^3) worst
 * case, so intended for up to a few hundred items.
 */
export function agglomerativeCluster(vectors: Float32Array[], opts: ClusterOptions = {}): number[] {
  const n = vectors.length;
  if (n === 0) return [];
  const k = Math.max(1, opts.k ?? 1);
  const minSimilarity = opts.minSimilarity ?? -Infinity;

  const sim: number[][] = [];
  for (let i = 0; i < n; i++) {
    sim.push(new Array<number>(n).fill(0));
    for (let j = 0; j < i; j++) sim[i][j] = sim[j][i] = cosine(vectors[i], vectors[j]);
  }

  const members: Array<number[] | null> = vectors.map((_, i) => [i]);
  let alive = n;
  while (alive > k) {
    let best = -Infinity;
    let bi = -1;
    let bj = -1;
    for (let i = 0; i < n; i++) {
      if (!members[i]) continue;
      for (let j = i + 1; j < n; j++) {
        if (members[j] && sim[i][j] > best) {
          best = sim[i][j];
          bi = i;
          bj = j;
        }
      }
    }
    if (bi < 0 || best < minSimilarity) break;
    const a = members[bi]!;
    const b = members[bj]!;
    // Average linkage: similarity to the merged cluster is the size-weighted mean
    for (let m = 0; m < n; m++) {
      if (!members[m] || m === bi || m === bj) continue;
      const merged = (sim[bi][m] * a.length + sim[bj][m] * b.length) / (a.length + b.length);
      sim[bi][m] = sim[m][bi] = merged;
    }
    members[bi] = a.concat(b);
    members[bj] = null;
    alive--;
  }

  const raw = new Array<number>(n).fill(-1);
  members.forEach((m, c) => m?.forEach((i) => (raw[i] = c)));
  const renumber = new Map<number, number>();
  return raw.map((c) => {
    if (!renumber.has(c)) renumber.set(c, renumber.size);
    return renumber.get(c)!;
  });
}

/**
 * Spherical k-means with fixed seeding (no randomness): the first centre
 * is the vector nearest the overall mean, each further centre the vector
 * least similar to the centres chosen so far. Returns a cluster number
 * per input, numbered by first appearance.
 */
export function kMeansCluster(vectors: Float32Array[], k: number, maxIterations = 50): number[] {
  const n = vectors.length;
  if (n === 0) return [];
  k = Math.max(1, Math.min(k, n));

  const mean = centroid(vectors);
  const seeds = [nearestCentroid(mean, vectors).index];
  const closest = vectors.map((v) => cosine(v, vectors[seeds[0]]));
  while (seeds.length < k) {
    let pick = -1;
    for (let i = 0; i < n; i++) if (!seeds.includes(i) && (pick < 0 || closest[i] < closest[pick])) pick = i;
    seeds.push(pick);
    for (let i = 0; i < n; i++) closest[i] = Math.max(closest[i], cosine(vectors[i], vectors[pick]));
  }

  let centres = seeds.map((s) => vectors[s]);
  let assignment = new Array<number>(n).fill(-1);
  for (let iter = 0; iter < maxIterations; iter++) {
    const next = vectors.map((v) => nearestCentroid(v, centres).index);
    const changed = next.some((c, i) => c !== assignment[i]);
    assignment = next;
    if (!changed) break;
    centres = centres.map((old, c) => {
      const members = vectors.filter((_, i) => assignment[i] === c);
      return members.length > 0 ? centroid(members) : old;
    });
  }

  const renumber = new Map<number, number>();
  return assignment.map((c) => {
    if (!renumber.has(c)) renumber.set(c, renumber.size);
    return renumber.get(c)!;
  });
}
