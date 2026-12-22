/**
 * Keeps `node_embedding` in step with the notes: one vector per eligible
 * content note, re-computed only when the note's words change.
 */

import { StorageAdapter } from '@hecate/storage';
import { EligibilityChecker } from '../signals/eligibility';
import { plainText, tokenize } from '../text/tokens';
import { Embedder } from './embedder';
import { decodeVector, encodeVector, textHash } from './codec';

export interface EmbeddingSyncOptions {
  /** Most notes to embed in one run. The rest wait for the next run. */
  maxNotes?: number;
  /** Notes handed to the model at once. */
  batchSize?: number;
  /** Stop starting new batches once this much time has passed. */
  budgetMs?: number;
  /** Clock, replaceable in tests. */
  clock?: () => number;
}

export interface EmbeddingSyncResult {
  embedded: number;
  removed: number;
  /** Notes still waiting for a vector after this run. */
  pending: number;
}

export interface StoredEmbedding {
  nodeId: string;
  parentId: string | null;
  /** Plain text the vector was computed from. */
  text: string;
  updatedAt: number;
  vec: Float32Array;
}

/** The model reads about 256 word pieces; longer text is cut so cost stays bounded. */
const MAX_CHARS = 1200;
const MIN_CHARS = 12;
const DELETE_CHUNK = 200;

/** The text a note is embedded from, or null when there is too little to say anything about. */
export function embeddableText(content: string): string | null {
  const text = plainText(content).slice(0, MAX_CHARS);
  if (text.length < MIN_CHARS || tokenize(text).length < 2) return null;
  return text;
}

export class EmbeddingStore {
  private eligibility: EligibilityChecker;
  /** What the last load read for each note, so unchanged vectors are not decoded again. Read-only to callers. */
  private loaded = new Map<string, { content: string; hash: string; text: string | null; vec: Float32Array | null }>();

  constructor(
    private adapter: StorageAdapter,
    private embedder: Embedder
  ) {
    this.eligibility = new EligibilityChecker(adapter);
  }

  /**
   * Embeds notes that are new or changed (most recently edited first) and
   * deletes vectors of notes that are gone, private or excluded. Throws if
   * the model fails; rows already written stay valid.
   */
  async sync(opts: EmbeddingSyncOptions = {}): Promise<EmbeddingSyncResult> {
    const maxNotes = opts.maxNotes ?? 96;
    const batchSize = Math.max(1, opts.batchSize ?? 16);
    const budgetMs = opts.budgetMs ?? 1500;
    const clock = opts.clock ?? Date.now;
    const started = clock();

    await this.eligibility.refresh();

    const nodes = await this.adapter.query<{ id: string; content: string }>(
      `SELECT id, content FROM node
       WHERE deleted_at IS NULL AND kind = 'content'
       ORDER BY updated_at DESC, id ASC`
    );
    const existing = new Map(
      (
        await this.adapter.query<{ node_id: string; model: string; text_hash: string }>(
          'SELECT node_id, model, text_hash FROM node_embedding'
        )
      ).map((r) => [r.node_id, r])
    );

    const wanted = new Set<string>();
    const todo: Array<{ id: string; text: string; hash: string }> = [];
    for (const node of nodes) {
      if (!this.eligibility.isEligible(node.id)) continue;
      const text = embeddableText(node.content);
      if (text === null) continue;
      wanted.add(node.id);
      const hash = textHash(text);
      const row = existing.get(node.id);
      if (!row || row.text_hash !== hash || row.model !== this.embedder.id) todo.push({ id: node.id, text, hash });
    }

    // Vectors of deleted, private, excluded or emptied notes must not linger
    const stale = [...existing.keys()].filter((id) => !wanted.has(id));
    for (let i = 0; i < stale.length; i += DELETE_CHUNK) {
      const chunk = stale.slice(i, i + DELETE_CHUNK);
      await this.adapter.execute(
        `DELETE FROM node_embedding WHERE node_id IN (${chunk.map(() => '?').join(',')})`,
        chunk
      );
    }

    let embedded = 0;
    while (embedded < Math.min(maxNotes, todo.length)) {
      if (embedded > 0 && clock() - started >= budgetMs) break;
      const batch = todo.slice(embedded, Math.min(embedded + batchSize, maxNotes));
      const vectors = await this.embedder.embed(batch.map((b) => b.text));
      if (vectors.length !== batch.length) throw new Error('Embedder returned the wrong number of vectors');
      const now = clock();
      await this.adapter.transaction(async () => {
        for (let i = 0; i < batch.length; i++) {
          await this.adapter.execute(
            `INSERT INTO node_embedding (node_id, model, dim, vec, text_hash, computed_at)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(node_id) DO UPDATE SET
               model = excluded.model, dim = excluded.dim, vec = excluded.vec,
               text_hash = excluded.text_hash, computed_at = excluded.computed_at`,
            [batch[i].id, this.embedder.id, vectors[i].length, encodeVector(vectors[i]), batch[i].hash, now]
          );
        }
      });
      embedded += batch.length;
    }

    return { embedded, removed: stale.length, pending: todo.length - embedded };
  }

  /**
   * Vectors of this model whose note is still present, eligible and
   * unchanged since it was embedded. Eligibility is checked again here so
   * a note made private after the last sync is never read.
   */
  async load(): Promise<StoredEmbedding[]> {
    await this.eligibility.refresh();
    const rows = await this.adapter.query<{
      node_id: string;
      parent_id: string | null;
      content: string;
      updated_at: number;
      text_hash: string;
    }>(
      `SELECT e.node_id, n.parent_id, n.content, n.updated_at, e.text_hash
       FROM node_embedding e JOIN node n ON n.id = e.node_id
       WHERE n.deleted_at IS NULL AND n.kind = 'content' AND e.model = ?
       ORDER BY n.updated_at DESC, e.node_id ASC`,
      [this.embedder.id]
    );

    // Text checks and decoded vectors are kept from the last load; only notes
    // whose words or stored vector changed are read and decoded again.
    const seen = new Set<string>();
    const missing: string[] = [];
    for (const r of rows) {
      seen.add(r.node_id);
      let c = this.loaded.get(r.node_id);
      if (!c || c.content !== r.content || c.hash !== r.text_hash) {
        const text = embeddableText(r.content);
        const valid = text !== null && textHash(text) === r.text_hash;
        c = { content: r.content, hash: r.text_hash, text: valid ? text : null, vec: c && c.hash === r.text_hash ? c.vec : null };
        this.loaded.set(r.node_id, c);
      }
      if (c.text !== null && !c.vec && this.eligibility.isEligible(r.node_id)) missing.push(r.node_id);
    }
    for (const id of [...this.loaded.keys()]) if (!seen.has(id)) this.loaded.delete(id);

    for (let i = 0; i < missing.length; i += DELETE_CHUNK) {
      const chunk = missing.slice(i, i + DELETE_CHUNK);
      const vecRows = await this.adapter.query<{ node_id: string; vec: unknown; text_hash: string }>(
        `SELECT node_id, vec, text_hash FROM node_embedding
         WHERE model = ? AND node_id IN (${chunk.map(() => '?').join(',')})`,
        [this.embedder.id, ...chunk]
      );
      for (const v of vecRows) {
        const c = this.loaded.get(v.node_id);
        if (c && c.hash === v.text_hash) c.vec = decodeVector(v.vec, this.embedder.dim);
      }
    }

    const out: StoredEmbedding[] = [];
    for (const r of rows) {
      if (!this.eligibility.isEligible(r.node_id)) continue;
      const c = this.loaded.get(r.node_id)!;
      if (c.text === null || !c.vec) continue;
      out.push({ nodeId: r.node_id, parentId: r.parent_id, text: c.text, updatedAt: Number(r.updated_at), vec: c.vec });
    }
    return out;
  }
}
