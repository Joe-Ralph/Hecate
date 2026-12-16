/**
 * Downloads the on-device embedding model into public/models/ so it is
 * served (web) or bundled (desktop) with the app instead of being fetched
 * from Hugging Face at run time. The files are not committed.
 *
 *   pnpm --filter @hecate/web fetch-model
 */

import { mkdir, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';

const MODEL = 'Xenova/all-MiniLM-L6-v2';
const FILES = ['config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/model_quantized.onnx'];
const HOST = process.env.HECATE_MODEL_HOST || 'https://huggingface.co';
const target = path.resolve(import.meta.dirname, '../public/models', MODEL);

for (const file of FILES) {
  const dest = path.join(target, file);
  try {
    const existing = await stat(dest);
    if (existing.size > 0) {
      console.log(`have  ${file} (${existing.size} bytes)`);
      continue;
    }
  } catch {}
  const url = `${HOST}/${MODEL}/resolve/main/${file}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(dest, bytes);
  console.log(`saved ${file} (${bytes.length} bytes)`);
}
console.log(`Model ready in ${target}`);
