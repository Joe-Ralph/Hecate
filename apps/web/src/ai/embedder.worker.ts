/// <reference lib="webworker" />
/**
 * Runs the sentence-embedding model off the main thread.
 *
 * Everything heavy (the model library, the WebAssembly runtime, the model
 * itself) is loaded here on the first request, so the app pays nothing
 * until the setting is switched on. Note text arrives by postMessage and
 * never leaves this worker: the only network requests are for model files.
 */

import { pipeline, env } from '@huggingface/transformers';
// The WebAssembly runtime is shipped with the app instead of being fetched
// from a CDN (the library's default), so it works offline and under the
// desktop shell's content security policy. The plain CPU build is used:
// 14 MB instead of 27 MB for the WebGPU-capable one.
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import ortFactoryUrl from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';
import type { WorkerRequest, WorkerResponse } from './localEmbedder';

let extractor: Promise<any> | null = null;

function load(modelId: string, modelBaseUrl: string | null): Promise<any> {
  const wasm = env.backends.onnx.wasm!;
  wasm.wasmPaths = { wasm: ortWasmUrl, mjs: ortFactoryUrl };
  // Threads need a cross-origin isolated page; without it one thread is all there is
  if (!self.crossOriginIsolated) wasm.numThreads = 1;
  // The library's own cache re-serves the runtime from a blob: URL, which a strict script-src refuses
  env.useWasmCache = false;

  if (modelBaseUrl) {
    // A folder (same origin or a mirror) laid out as <base>/<model id>/...
    env.allowLocalModels = true;
    env.allowRemoteModels = false;
    env.localModelPath = modelBaseUrl.endsWith('/') ? modelBaseUrl : `${modelBaseUrl}/`;
    env.useBrowserCache = false;
  }
  return pipeline('feature-extraction', modelId, { dtype: 'q8', device: 'wasm' });
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const { id, texts, modelId, modelBaseUrl } = event.data;
  try {
    extractor ??= load(modelId, modelBaseUrl);
    const run = await extractor;
    const out = await run(texts, { pooling: 'mean', normalize: true });
    const data = new Float32Array(out.data as Float32Array);
    const reply: WorkerResponse = { id, dim: out.dims[1], data };
    (self as DedicatedWorkerGlobalScope).postMessage(reply, [data.buffer]);
  } catch (err) {
    // Let the next request try again from scratch (e.g. once the network is back)
    extractor = null;
    const reply: WorkerResponse = { id, error: err instanceof Error ? err.message : String(err) };
    (self as DedicatedWorkerGlobalScope).postMessage(reply);
  }
};
