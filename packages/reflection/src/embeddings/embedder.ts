/**
 * Optional on-device sentence embeddings.
 *
 * This package only knows the interface: the real model lives in the app
 * (a Web Worker in `apps/web`) and is handed to the engine. Nothing here
 * imports a model, the DOM or the network.
 */

import { tokenize } from '../text/tokens';
import { normalize } from './math';

export interface Embedder {
  /** Stable name of the model; stored with every vector so a model change re-embeds. */
  id: string;
  dim: number;
  /** One L2-normalised vector per text, in order. */
  embed(texts: string[]): Promise<Float32Array[]>;
}

function hash32(text: string, seed: number): number {
  let h = (0x811c9dc5 ^ seed) >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/**
 * Deterministic stand-in for tests: a hashed bag of stemmed words. Texts
 * that share words get similar vectors; it knows nothing about meaning.
 * `synonyms` maps words onto a shared concept so tests can imitate
 * paraphrase without a model.
 */
export class FakeEmbedder implements Embedder {
  id = 'fake-hash-v1';
  calls = 0;
  embedded = 0;

  constructor(
    public dim = 64,
    private synonyms: Record<string, string> = {}
  ) {}

  async embed(texts: string[]): Promise<Float32Array[]> {
    this.calls++;
    this.embedded += texts.length;
    return texts.map((t) => this.embedOne(t));
  }

  embedOne(text: string): Float32Array {
    const v = new Float32Array(this.dim);
    for (const raw of tokenize(text)) {
      const term = this.synonyms[raw] ?? raw;
      // Two signed slots per term keeps unrelated terms close to orthogonal
      for (const seed of [1, 2]) {
        const h = hash32(term, seed);
        v[h % this.dim] += h & 0x80000000 ? -1 : 1;
      }
    }
    if (v.every((x) => x === 0)) v[hash32(text, 3) % this.dim] = 1;
    return normalize(v);
  }
}
