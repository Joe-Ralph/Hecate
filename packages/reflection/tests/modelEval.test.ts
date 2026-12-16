/**
 * Evaluation of the real on-device model against the shared fixture.
 *
 * Skipped unless HECATE_EVAL_MODEL=1, because it downloads the model
 * (about 23 MB) on first run:
 *
 *   HECATE_EVAL_MODEL=1 pnpm --filter @hecate/reflection exec vitest run tests/modelEval.test.ts
 *
 * Optional: HECATE_EVAL_MODEL_ID (default Xenova/all-MiniLM-L6-v2),
 * HECATE_EVAL_DEVICE (cpu = native onnxruntime, wasm = the browser's backend),
 * HECATE_MODEL_CACHE (download folder), HECATE_EVAL_OUT (write results as JSON).
 */

import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { EVAL_NOTES, RELATED_PAIRS, EvalNote } from './fixtures/evalNotes';
import { scoreTaskDetection, scoreRelatedness, scoreThemePurity } from './fixtures/evalHarness';
import { HINT_DEV, DUPLICATE_TASKS } from './fixtures/semanticExtras';
import { detectAction, actionSignature } from '../src/text/actions';
import { tokenize } from '../src/text/tokens';
import { buildCorpus, inverseDocFrequency } from '../src/text/keyphrases';
import {
  Embedder,
  agglomerativeCluster,
  kMeansCluster,
  dot,
  normalize,
  centroid,
  topKMeanSimilarity,
  clusterThemes,
  groupDuplicates,
  HintedTaskDetector,
  NEEDS_ACTION_EXAMPLES,
  STATEMENT_EXAMPLES,
  HINT_MARGIN,
  RELATED_THRESHOLD,
  DUPLICATE_THRESHOLD,
  THEME_MIN_SIMILARITY,
} from '../src/embeddings';

const ENABLED = process.env.HECATE_EVAL_MODEL === '1';
const MODEL_ID = process.env.HECATE_EVAL_MODEL_ID || 'Xenova/all-MiniLM-L6-v2';
const DEVICE = process.env.HECATE_EVAL_DEVICE || 'cpu';
const CACHE_DIR = process.env.HECATE_MODEL_CACHE || path.resolve(__dirname, '../.model-cache');

const f2 = (n: number) => n.toFixed(2);
const results: Record<string, unknown> = {};

function dirSize(dir: string): number {
  if (!fs.existsSync(dir)) return 0;
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    total += entry.isDirectory() ? dirSize(p) : fs.statSync(p).size;
  }
  return total;
}

/** TF-IDF vectors from the existing text module: the static method given the same clustering and cosine. */
function tfidfVectors(texts: string[]): Float32Array[] {
  const corpus = buildCorpus(texts);
  const vocab = new Map<string, number>();
  const docs = texts.map((t) => tokenize(t));
  for (const d of docs) for (const s of d) if (!vocab.has(s)) vocab.set(s, vocab.size);
  return docs.map((d) => {
    const v = new Float32Array(vocab.size);
    for (const s of d) v[vocab.get(s)!] += inverseDocFrequency(corpus, s);
    return normalize(v);
  });
}

function jaccard(a: string, b: string): number {
  const x = new Set(tokenize(a));
  const y = new Set(tokenize(b));
  let inter = 0;
  for (const t of x) if (y.has(t)) inter++;
  return inter / Math.max(1, x.size + y.size - inter);
}

/** Precision and recall of "same task" decisions over all pairs of DUPLICATE_TASKS. */
function scoreDuplicates(same: (i: number, j: number) => boolean) {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  for (let i = 0; i < DUPLICATE_TASKS.length; i++) {
    for (let j = i + 1; j < DUPLICATE_TASKS.length; j++) {
      const truth = DUPLICATE_TASKS[i].group !== null && DUPLICATE_TASKS[i].group === DUPLICATE_TASKS[j].group;
      const said = same(i, j);
      if (said && truth) tp++;
      else if (said) fp++;
      else if (truth) fn++;
    }
  }
  return { precision: tp + fp === 0 ? 1 : tp / (tp + fp), recall: tp / (tp + fn), falseMerges: fp };
}

describe.skipIf(!ENABLED)(`on-device model evaluation (${MODEL_ID}, ${DEVICE})`, () => {
  let embedder: Embedder;
  let noteVecs: Map<string, Float32Array>;
  const vecOf = (n: EvalNote) => noteVecs.get(n.id)!;

  beforeAll(async () => {
    const { pipeline, env } = await import('@huggingface/transformers');
    env.cacheDir = CACHE_DIR;
    const sizeBefore = dirSize(CACHE_DIR);
    const rssBefore = process.memoryUsage().rss;

    const t0 = performance.now();
    const extractor: any = await pipeline('feature-extraction', MODEL_ID, { dtype: 'q8', device: DEVICE as any });
    const loadMs = performance.now() - t0;

    embedder = {
      id: `${MODEL_ID}:q8`,
      dim: 384,
      async embed(texts: string[]) {
        if (texts.length === 0) return [];
        const out = await extractor(texts, { pooling: 'mean', normalize: true });
        const [n, dim] = out.dims as number[];
        const data = out.data as Float32Array;
        return Array.from({ length: n }, (_, i) => data.slice(i * dim, (i + 1) * dim));
      },
    };

    const t1 = performance.now();
    const first = await embedder.embed([EVAL_NOTES[0].text]);
    const firstMs = performance.now() - t1;
    embedder.dim = first[0].length;

    const vecs = await embedder.embed(EVAL_NOTES.map((n) => n.text));
    noteVecs = new Map(EVAL_NOTES.map((n, i) => [n.id, vecs[i]]));

    results.setup = {
      model: MODEL_ID,
      device: DEVICE,
      dim: embedder.dim,
      downloadedNow: sizeBefore === 0,
      modelBytesOnDisk: dirSize(CACHE_DIR),
      loadMs: Math.round(loadMs),
      firstEmbedMs: Math.round(firstMs),
      rssBeforeMB: Math.round(rssBefore / 1e6),
      rssAfterLoadMB: Math.round(process.memoryUsage().rss / 1e6),
      cpu: os.cpus()[0]?.model,
      cores: os.cpus().length,
      node: process.version,
    };
    console.log('SETUP', JSON.stringify(results.setup, null, 1));
  }, 600_000);

  it('related notes: paraphrase pairs found vs cross-theme false links', () => {
    const lines: string[] = [];
    const sweep: Array<Record<string, number>> = [];
    for (const t of [0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7, 0.82]) {
      const s = scoreRelatedness((a, b) => dot(vecOf(a), vecOf(b)) >= t);
      sweep.push({ threshold: t, ...s });
      lines.push(`  model cosine >= ${f2(t)}: pair recall ${f2(s.pairRecall)}, cross-theme false links ${s.crossThemeFalseLinks}`);
    }
    const tfidf = new Map(tfidfVectors(EVAL_NOTES.map((n) => n.text)).map((v, i) => [EVAL_NOTES[i].id, v]));
    const staticSweep: Array<Record<string, number>> = [];
    for (const t of [0.05, 0.1, 0.15, 0.2, 0.3]) {
      const s = scoreRelatedness((a, b) => dot(tfidf.get(a.id)!, tfidf.get(b.id)!) >= t);
      staticSweep.push({ threshold: t, ...s });
      lines.push(`  static TF-IDF cosine >= ${f2(t)}: pair recall ${f2(s.pairRecall)}, cross-theme false links ${s.crossThemeFalseLinks}`);
    }
    const totalLinks = (t: number) => {
      let c = 0;
      for (let i = 0; i < EVAL_NOTES.length; i++) for (let j = i + 1; j < EVAL_NOTES.length; j++) if (dot(vecOf(EVAL_NOTES[i]), vecOf(EVAL_NOTES[j])) >= t) c++;
      return c;
    };
    const jac = scoreRelatedness((a, b) => jaccard(a.text, b.text) >= 0.2);
    const chosen = scoreRelatedness((a, b) => dot(vecOf(a), vecOf(b)) >= RELATED_THRESHOLD);
    const pairSims = RELATED_PAIRS.map(([a, b]) => `${a}-${b} ${f2(dot(noteVecs.get(a)!, noteVecs.get(b)!))}`);
    console.log(
      `RELATEDNESS\n  static word overlap (Jaccard >= 0.20): pair recall ${f2(jac.pairRecall)}, cross-theme false links ${jac.crossThemeFalseLinks}\n` +
        lines.join('\n') +
        `\n  CHOSEN model threshold ${RELATED_THRESHOLD}: pair recall ${f2(chosen.pairRecall)}, cross-theme false links ${chosen.crossThemeFalseLinks}, links in total ${totalLinks(RELATED_THRESHOLD)} of ${(EVAL_NOTES.length * (EVAL_NOTES.length - 1)) / 2} possible` +
        `\n  cosine of each paraphrase pair: ${pairSims.join(', ')}`
    );
    results.relatedness = { staticJaccard: jac, model: chosen, totalLinks: totalLinks(RELATED_THRESHOLD), modelThreshold: RELATED_THRESHOLD, sweep, staticSweep, pairSims };
    expect(chosen.pairRecall).toBeGreaterThan(jac.pairRecall);
  });

  it('themes: purity of clusters, model vs TF-IDF with the same clustering', () => {
    const texts = EVAL_NOTES.map((n) => n.text);
    const modelVecs = EVAL_NOTES.map(vecOf);
    const staticVecs = tfidfVectors(texts);
    const purityAt = (vecs: Float32Array[], k: number, method: 'agglomerative' | 'kmeans' = 'agglomerative') => {
      const a = method === 'kmeans' ? kMeansCluster(vecs, k) : agglomerativeCluster(vecs, { k });
      const byId = new Map(EVAL_NOTES.map((n, i) => [n.id, String(a[i])]));
      const sizes = [...new Set(a)].map((c) => a.filter((x) => x === c).length).sort((x, y) => y - x);
      return { ...scoreThemePurity((n) => byId.get(n.id)!), sizes };
    };
    const rows: Array<Record<string, unknown>> = [];
    const lines: string[] = [];
    for (const k of [5, 6, 8, 10]) {
      const m = purityAt(modelVecs, k);
      const s = purityAt(staticVecs, k);
      rows.push({ k, model: m.purity, static: s.purity, modelSizes: m.sizes, staticSizes: s.sizes });
      lines.push(`  agglomerative k=${k}: model purity ${f2(m.purity)} (sizes ${m.sizes.join('/')}), static TF-IDF purity ${f2(s.purity)} (sizes ${s.sizes.join('/')})`);
      const mk = purityAt(modelVecs, k, 'kmeans');
      const sk = purityAt(staticVecs, k, 'kmeans');
      rows.push({ k, method: 'kmeans', model: mk.purity, static: sk.purity, modelSizes: mk.sizes, staticSizes: sk.sizes });
      lines.push(`  k-means       k=${k}: model purity ${f2(mk.purity)} (sizes ${mk.sizes.join('/')}), static TF-IDF purity ${f2(sk.purity)} (sizes ${sk.sizes.join('/')})`);
    }
    // What the app does: no fixed k, groups of 2+ are themes, the rest are ungrouped
    const themes = clusterThemes(EVAL_NOTES.map((n) => ({ id: n.id, text: n.text, vec: vecOf(n) })));
    const themeOf = new Map<string, string>();
    themes.forEach((t, i) => t.nodeIds.forEach((id) => themeOf.set(id, String(i))));
    const auto = scoreThemePurity((n) => themeOf.get(n.id) ?? null);
    console.log(
      `THEMES\n${lines.join('\n')}\n  app default (merge until similarity < ${THEME_MIN_SIMILARITY}, groups of 3+): purity ${f2(auto.purity)} in ${auto.groups} themes, ` +
        `${EVAL_NOTES.length - themeOf.size} notes ungrouped\n` +
        themes.map((t) => `    [${t.nodeIds.length}] ${t.label}: ${t.nodeIds.join(' ')}`).join('\n')
    );
    results.themes = { rows, auto: { ...auto, ungrouped: EVAL_NOTES.length - themeOf.size, labels: themes.map((t) => ({ label: t.label, ids: t.nodeIds })) } };
    expect(rows.length).toBe(8);
  });

  it('hinted tasks: rules alone vs rules plus model', async () => {
    const rules = scoreTaskDetection((n) => detectAction(n.text)?.title ?? null);

    // 1. Choose the scoring method and margin on the development set only
    const protos = await embedder.embed([...NEEDS_ACTION_EXAMPLES, ...STATEMENT_EXAMPLES]);
    const need = protos.slice(0, NEEDS_ACTION_EXAMPLES.length);
    const stmt = protos.slice(NEEDS_ACTION_EXAMPLES.length);
    const devVecs = await embedder.embed(HINT_DEV.map((d) => d.text));
    const methods: Record<string, (v: Float32Array) => number> = {
      centroid: (v) => dot(v, centroid(need)) - dot(v, centroid(stmt)),
      top1: (v) => topKMeanSimilarity(v, need, 1) - topKMeanSimilarity(v, stmt, 1),
      top3: (v) => topKMeanSimilarity(v, need, 3) - topKMeanSimilarity(v, stmt, 3),
    };
    const devLines: string[] = [];
    const dev: Record<string, unknown> = {};
    for (const [name, score] of Object.entries(methods)) {
      const scores = devVecs.map(score);
      const row: string[] = [];
      for (const m of [0, 0.025, 0.05, 0.075, 0.1, 0.15]) {
        const tp = HINT_DEV.filter((d, i) => d.needsAction && scores[i] >= m).length;
        const fp = HINT_DEV.filter((d, i) => !d.needsAction && scores[i] >= m).length;
        const pos = HINT_DEV.filter((d) => d.needsAction).length;
        row.push(`${m}: P ${f2(tp + fp ? tp / (tp + fp) : 1)} R ${f2(tp / pos)}`);
        dev[`${name}@${m}`] = { precision: tp + fp ? tp / (tp + fp) : 1, recall: tp / pos };
      }
      devLines.push(`  dev set, ${name} margin -> ${row.join(' | ')}`);
    }

    // 2. Apply the shipped detector, untouched, to the shared evaluation set
    const detector = await HintedTaskDetector.create(embedder);
    const combined = scoreTaskDetection((n) => detector.detect(n.text, vecOf(n))?.title ?? null);

    // 3. For transparency only: how the evaluation set would respond to other margins
    const sweepLines: string[] = [];
    const sweep: Array<Record<string, unknown>> = [];
    for (const m of [0, 0.025, 0.05, 0.075, 0.1, 0.15]) {
      const d = await HintedTaskDetector.create(embedder, m);
      const s = scoreTaskDetection((n) => d.detect(n.text, vecOf(n))?.title ?? null);
      sweep.push({ margin: m, precision: s.precision, recall: s.recall, implicitRecall: s.implicitRecall, falsePositives: s.falsePositives });
      sweepLines.push(`  eval set at margin ${m}: precision ${f2(s.precision)}, recall ${f2(s.recall)}, implicit ${f2(s.implicitRecall)}, false positives [${s.falsePositives}]`);
    }
    const implicitScores = EVAL_NOTES.filter((n) => n.implicit).map((n) => `${n.id} ${f2(detector.score(vecOf(n)))}`);

    const line = (label: string, s: typeof rules) =>
      `  ${label}: precision ${f2(s.precision)}, recall ${f2(s.recall)} (explicit ${f2(s.explicitRecall)}, implicit ${f2(s.implicitRecall)}), ` +
      `title accuracy ${f2(s.titleAccuracy)}; false positives [${s.falsePositives}], missed [${s.missed}]`;
    console.log(
      `TASK DETECTION\n${line('static rules', rules)}\n${line(`rules + model (margin ${HINT_MARGIN}, chosen on dev set)`, combined)}\n` +
        `${devLines.join('\n')}\n${sweepLines.join('\n')}\n  margin score of each implicit eval note: ${implicitScores.join(', ')}`
    );
    results.tasks = { rules, combined, margin: HINT_MARGIN, dev, sweep, implicitScores };
    expect(combined.explicitRecall).toBeGreaterThanOrEqual(rules.explicitRecall);
  });

  it('task de-duplication: same task in different words', async () => {
    const vecs = await embedder.embed(DUPLICATE_TASKS.map((t) => t.text));
    const signature = scoreDuplicates((i, j) => actionSignature(DUPLICATE_TASKS[i].text) === actionSignature(DUPLICATE_TASKS[j].text));
    const overlap = scoreDuplicates((i, j) => jaccard(DUPLICATE_TASKS[i].text, DUPLICATE_TASKS[j].text) >= 0.5);
    const lines: string[] = [];
    const sweep: Array<Record<string, number>> = [];
    for (const t of [0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85]) {
      const s = scoreDuplicates((i, j) => dot(vecs[i], vecs[j]) >= t);
      sweep.push({ threshold: t, ...s });
      lines.push(`  model cosine >= ${f2(t)}: precision ${f2(s.precision)}, recall ${f2(s.recall)}, false merges ${s.falseMerges}`);
    }
    const idx = DUPLICATE_TASKS.map((_, i) => i);
    const groups = groupDuplicates(idx, (i) => vecs[i]);
    const groupOf = new Map<number, number>();
    groups.forEach((g, gi) => g.forEach((i) => groupOf.set(i, gi)));
    const chosen = scoreDuplicates((i, j) => groupOf.get(i) === groupOf.get(j));
    const sims: string[] = [];
    for (let i = 0; i < DUPLICATE_TASKS.length; i++)
      for (let j = i + 1; j < DUPLICATE_TASKS.length; j++)
        if (dot(vecs[i], vecs[j]) >= 0.5) sims.push(`    ${f2(dot(vecs[i], vecs[j]))} ${DUPLICATE_TASKS[i].group !== null && DUPLICATE_TASKS[i].group === DUPLICATE_TASKS[j].group ? 'same     ' : 'DIFFERENT'} "${DUPLICATE_TASKS[i].text}" / "${DUPLICATE_TASKS[j].text}"`);
    console.log('DE-DUPLICATION pairs at cosine >= 0.50\n' + sims.sort().reverse().join('\n'));
    console.log(
      `DE-DUPLICATION (6 duplicate pairs, 6 look-alike different tasks)\n` +
        `  static same-words signature: precision ${f2(signature.precision)}, recall ${f2(signature.recall)}, false merges ${signature.falseMerges}\n` +
        `  static word overlap >= 0.50: precision ${f2(overlap.precision)}, recall ${f2(overlap.recall)}, false merges ${overlap.falseMerges}\n` +
        `${lines.join('\n')}\n  CHOSEN model threshold ${DUPLICATE_THRESHOLD} (grouped): precision ${f2(chosen.precision)}, recall ${f2(chosen.recall)}, false merges ${chosen.falseMerges}`
    );
    results.dedupe = { signature, overlap, model: chosen, threshold: DUPLICATE_THRESHOLD, sweep };
    expect(chosen.recall).toBeGreaterThanOrEqual(signature.recall);
  });

  it('speed: per note and for 1,000 notes', async () => {
    // 1,000 distinct note-length texts built from the fixture sentences
    const base = EVAL_NOTES.map((n) => n.text);
    const texts = Array.from({ length: 1000 }, (_, i) => `${base[i % base.length]} (${i}) ${base[(i * 7 + 3) % base.length]}`.slice(0, 40 + (i % 5) * 40));
    const single: number[] = [];
    for (let i = 0; i < 30; i++) {
      const t = performance.now();
      await embedder.embed([base[i % base.length]]);
      single.push(performance.now() - t);
    }
    single.sort((a, b) => a - b);

    const timeBatch = async (batchSize: number) => {
      const t = performance.now();
      for (let i = 0; i < texts.length; i += batchSize) await embedder.embed(texts.slice(i, i + batchSize));
      return performance.now() - t;
    };
    const batch16 = await timeBatch(16);
    const batch1 = await timeBatch(1);
    const rss = process.memoryUsage().rss;

    // The pure-JS work on stored vectors: all pairs among 1,000 notes
    const vecs = await embedder.embed(texts.slice(0, 64));
    const thousand = Array.from({ length: 1000 }, (_, i) => vecs[i % vecs.length]);
    const t = performance.now();
    let hits = 0;
    for (let i = 0; i < 1000; i++) for (let j = i + 1; j < 1000; j++) if (dot(thousand[i], thousand[j]) >= 0.5) hits++;
    const pairsMs = performance.now() - t;

    results.speed = {
      singleNoteMedianMs: +single[15].toFixed(2),
      singleNoteP90Ms: +single[26].toFixed(2),
      thousandNotesBatch16Ms: Math.round(batch16),
      thousandNotesOneByOneMs: Math.round(batch1),
      rssAfterThousandMB: Math.round(rss / 1e6),
      allPairsCosine1000Ms: Math.round(pairsMs),
    };
    console.log('SPEED', JSON.stringify(results.speed, null, 1), hits > -1 ? '' : '');
    expect(batch16).toBeGreaterThan(0);

    if (process.env.HECATE_EVAL_OUT) fs.writeFileSync(process.env.HECATE_EVAL_OUT, JSON.stringify(results, null, 2));
  }, 600_000);
});
