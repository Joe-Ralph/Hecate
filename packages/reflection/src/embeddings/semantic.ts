/**
 * Everything the engine can do with an optional on-device embedder, in
 * one place. If the model is missing or fails, every method reports
 * "nothing" and the engine carries on exactly as it does without it.
 */

import { StorageAdapter } from '@hecate/storage';
import type { UnlinkedConnectionPair } from '../signals/connections';
import { Embedder } from './embedder';
import { EmbeddingStore, EmbeddingSyncOptions, EmbeddingSyncResult, StoredEmbedding } from './store';
import { findRelatedByEmbedding, RelatedCache, RelatedOptions } from './related';
import { clusterThemes, Theme, ThemeOptions } from './themes';
import { DetectedTask, HintedTaskDetector } from './hintedTasks';
import { groupDuplicates } from './dedupe';

export interface SemanticTask extends DetectedTask {
  nodeId: string;
  /** Other notes that ask for the same thing in different words. */
  duplicateNodeIds: string[];
}

export class SemanticIndex {
  private store: EmbeddingStore;
  private running: Promise<EmbeddingSyncResult | null> | null = null;
  private healthy = false;
  private detector: HintedTaskDetector | null = null;
  /** Similar-note pairs kept between refreshes, so only changed notes are compared again. */
  private related = new RelatedCache();
  /** After a failure the model is left alone for a while rather than retried on every refresh. */
  private retryAfter = 0;
  lastError: unknown = null;

  constructor(
    private adapter: StorageAdapter,
    private embedder: Embedder,
    private retryDelayMs = 5 * 60 * 1000
  ) {
    this.store = new EmbeddingStore(adapter, embedder);
  }

  /** True once the model has answered in this session and has not failed since. */
  get available(): boolean {
    return this.healthy;
  }

  /**
   * Brings stored vectors up to date within the given budget. Never
   * throws: a failed model returns null. Overlapping calls share one run.
   */
  sync(opts: EmbeddingSyncOptions = {}): Promise<EmbeddingSyncResult | null> {
    if (this.running) return this.running;
    if (Date.now() < this.retryAfter) return Promise.resolve(null);
    this.running = this.store
      .sync(opts)
      .then((result) => {
        this.healthy = true;
        this.lastError = null;
        return result;
      })
      .catch((err) => {
        this.healthy = false;
        this.lastError = err;
        this.retryAfter = Date.now() + this.retryDelayMs;
        return null;
      })
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }

  private async vectors(): Promise<StoredEmbedding[]> {
    if (!this.healthy) return [];
    try {
      return await this.store.load();
    } catch {
      return [];
    }
  }

  /** Related-but-unlinked notes, or null when the caller should use its word-overlap method. */
  async findConnections(now: number = Date.now(), opts: RelatedOptions = {}): Promise<UnlinkedConnectionPair[] | null> {
    const vectors = await this.vectors();
    if (vectors.length < 2) return null;
    try {
      return await findRelatedByEmbedding(this.adapter, vectors, now, opts, this.related);
    } catch {
      this.related.clear();
      return null;
    }
  }

  /** Comparisons the last related-notes search made (all of them on a first run, few after). */
  get lastRelatedComparisons(): number {
    return this.related.lastComparisons;
  }

  /**
   * Drops items whose note says the same thing as an earlier item's note,
   * keeping the first of each group (so pass the preferred ones first).
   * Items whose note has no stored vector are always kept. Returns the input
   * unchanged when the model is unavailable.
   */
  async dropDuplicates<T>(items: T[], nodeIdOf: (item: T) => string | undefined): Promise<T[]> {
    if (items.length < 2) return items;
    const byNode = new Map((await this.vectors()).map((v) => [v.nodeId, v.vec]));
    const withVec = items.filter((item) => byNode.has(nodeIdOf(item) ?? ''));
    if (withVec.length < 2) return items;
    const dropped = new Set<T>();
    for (const group of groupDuplicates(withVec, (item) => byNode.get(nodeIdOf(item)!)!)) {
      for (const duplicate of group.slice(1)) dropped.add(duplicate);
    }
    return items.filter((item) => !dropped.has(item));
  }

  /** Themes among notes edited in the last `days`. Empty when the model is unavailable. */
  async themes(now: number = Date.now(), days = 30, opts: ThemeOptions = {}): Promise<Theme[]> {
    const since = now - days * 24 * 60 * 60 * 1000;
    const recent = (await this.vectors()).filter((v) => v.updatedAt >= since);
    return clusterThemes(
      recent.map((v) => ({ id: v.nodeId, text: v.text, vec: v.vec })),
      opts
    );
  }

  /**
   * Tasks found in notes edited in the last `days`: explicit ones by rule,
   * hinted ones by the model, the same task in two notes reported once.
   * Empty when the model is unavailable (callers then use the rules alone).
   */
  async tasks(now: number = Date.now(), days = 30): Promise<SemanticTask[]> {
    const since = now - days * 24 * 60 * 60 * 1000;
    const recent = (await this.vectors()).filter((v) => v.updatedAt >= since);
    if (recent.length === 0) return [];
    try {
      this.detector ??= await HintedTaskDetector.create(this.embedder);
    } catch (err) {
      this.healthy = false;
      this.lastError = err;
      return [];
    }
    const found: Array<{ task: DetectedTask; note: StoredEmbedding }> = [];
    for (const note of recent) {
      const task = this.detector.detect(note.text, note.vec);
      if (task) found.push({ task, note });
    }
    // Most confident first, so the clearest wording represents each group
    found.sort((a, b) => b.task.confidence - a.task.confidence || a.note.nodeId.localeCompare(b.note.nodeId));
    return groupDuplicates(found, (f) => f.note.vec).map((group) => ({
      ...group[0].task,
      nodeId: group[0].note.nodeId,
      duplicateNodeIds: group.slice(1).map((g) => g.note.nodeId),
    }));
  }
}
