/**
 * Main-thread side of the on-device model: a thin Embedder that forwards
 * texts to the worker. Importing this file costs almost nothing; the model
 * library lives in the worker's own chunk and loads on first use.
 */

import type { Embedder } from '@hecate/reflection';

export const LOCAL_MODEL_ID = 'Xenova/all-MiniLM-L6-v2';
export const LOCAL_MODEL_DOWNLOAD_MB = 23;

export interface WorkerRequest {
  id: number;
  texts: string[];
  modelId: string;
  /** Folder holding `<model id>/...`; null downloads from Hugging Face. */
  modelBaseUrl: string | null;
}

export type WorkerResponse = { id: number; dim: number; data: Float32Array } | { id: number; error: string };

export class LocalModelEmbedder implements Embedder {
  id = `${LOCAL_MODEL_ID}:q8`;
  dim = 384;
  private worker: Worker | null = null;
  private nextId = 1;
  private waiting = new Map<number, { resolve: (v: Float32Array[]) => void; reject: (e: Error) => void }>();

  constructor(private modelBaseUrl: string | null = null) {}

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL('./embedder.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data;
      const pending = this.waiting.get(msg.id);
      if (!pending) return;
      this.waiting.delete(msg.id);
      if ('error' in msg) {
        pending.reject(new Error(msg.error));
        return;
      }
      const vectors: Float32Array[] = [];
      for (let i = 0; i + msg.dim <= msg.data.length; i += msg.dim) vectors.push(msg.data.subarray(i, i + msg.dim));
      pending.resolve(vectors);
    };
    worker.onerror = (event) => {
      // The worker script itself failed (blocked, missing, out of memory): fail everything waiting
      const error = new Error(event.message || 'The on-device model could not start');
      for (const pending of this.waiting.values()) pending.reject(error);
      this.waiting.clear();
      this.dispose();
    };
    this.worker = worker;
    return worker;
  }

  embed(texts: string[]): Promise<Float32Array[]> {
    if (texts.length === 0) return Promise.resolve([]);
    return new Promise((resolve, reject) => {
      let worker: Worker;
      try {
        worker = this.ensureWorker();
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
        return;
      }
      const id = this.nextId++;
      this.waiting.set(id, { resolve, reject });
      const request: WorkerRequest = { id, texts, modelId: LOCAL_MODEL_ID, modelBaseUrl: this.modelBaseUrl };
      worker.postMessage(request);
    });
  }

  /** Stops the worker and frees the model's memory. */
  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    for (const pending of this.waiting.values()) pending.reject(new Error('The on-device model was switched off'));
    this.waiting.clear();
  }
}
