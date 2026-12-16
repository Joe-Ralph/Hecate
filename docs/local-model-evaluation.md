# On-device model for the reflection engine: evaluation

Branch `claude/local-model-reflection-engine-34a821`, measured 2026-12-16.

**Recommendation: adopt as an optional add-on, off by default.** The model clearly beats the static methods at finding related notes, grouping notes into themes and recognising the same task in different words. Its gain on hinted tasks is real on this data but fragile. It costs a 23 MB one-time model download plus 14 MB of runtime shipped with the app, and nothing on the main bundle. The engine works unchanged without it.

## What was measured

- Model: `Xenova/all-MiniLM-L6-v2`, quantized (q8), 384 dimensions, mean pooling, normalised. Run through Transformers.js 4.3.2.
- Data: the shared set in `packages/reflection/tests/fixtures/evalNotes.ts` (41 notes, 5 paraphrase pairs), unchanged. Scored with the shared `evalHarness.ts`.
- The evaluation ran for real, in Node, with `HECATE_EVAL_MODEL=1`. Every number below is copied from its printed output or from a browser measurement described under Costs.
- Machine: AMD Ryzen 5 7600 (6 cores, 12 threads), Windows 11, Node 26.13, Chrome 156. This is not a low-end machine; see the note under Costs.

To repeat it:

```
HECATE_EVAL_MODEL=1 pnpm --filter @hecate/reflection exec vitest run tests/modelEval.test.ts
```

## Results

| Measure | Static baseline | With on-device model | Verdict |
|---|---|---|---|
| Task detection, precision | 0.89 | 0.90 | Same (no new false positives) |
| Task detection, recall | 0.76 | 0.90 | Better |
| Recall on explicit tasks | 1.00 | 1.00 | Same (rules still decide these) |
| Recall on hinted tasks | 0.00 (0 of 5) | 0.60 (3 of 5) | Better, but fragile |
| Task title accuracy | 0.94 | 0.94 | Same (titles still come from the rules) |
| Related notes, paraphrase pairs found | 0.00 (0 of 5) | 0.60 (3 of 5) | Better |
| Related notes, cross-theme false links | 1 | 0 | Better |
| Theme purity, 5 groups, same clustering | 0.34 (TF-IDF) | 0.73 | Better |
| Theme purity, 5 groups, k-means | 0.39 (TF-IDF) | 0.68 | Better |
| Same task in different words, found | 0 of 6 (same-words signature) | 3 of 6 | Better |
| Same task, wrong merges | 0 | 0 | Same |

### Related notes

Word overlap finds none of the five paraphrase pairs, at any threshold. A stronger static method (TF-IDF cosine) also finds none, and produces 1 to 9 false links depending on threshold.

| Model cosine at or above | Pairs found | Cross-theme false links |
|---|---|---|
| 0.30 | 4 of 5 | 8 |
| 0.35 | 3 of 5 | 2 |
| 0.40 | 3 of 5 | 1 |
| **0.45 (chosen)** | **3 of 5** | **0** |
| 0.50 to 0.65 | 1 of 5 | 0 |
| 0.70 | 0 of 5 | 0 |
| 0.82 (the config default) | 0 of 5 | 0 |

At 0.45 the model links 10 of the 820 possible note pairs. The existing `embeddingSimilarityThreshold: 0.82` would find nothing with this model; the new code uses its own constant (`RELATED_THRESHOLD = 0.45`) and leaves that config value alone.

The two pairs it misses score 0.32 and 0.25. One of them ("The tap in the kitchen is still dripping" and "Need to find a plumber who works weekends") is a problem and its solution, not a paraphrase. Embeddings measure shared topic, not that kind of reasoning.

### Themes

Purity is only comparable at the same number of groups, so both sides were clustered with the same algorithm into the same number of groups.

| Groups | Model, agglomerative | TF-IDF, agglomerative | Model, k-means | TF-IDF, k-means |
|---|---|---|---|---|
| 5 | 0.73 | 0.34 | 0.68 | 0.39 |
| 6 | 0.76 | 0.37 | 0.68 | 0.41 |
| 8 | 0.83 | 0.41 | 0.73 | 0.46 |
| 10 | 0.85 | 0.44 | 0.73 | 0.54 |

The TF-IDF clusters collapse into one large group plus singletons (sizes 37/1/1/1/1 at five groups), because short notes on the same subject rarely share words. This is a fair picture of clustering on word vectors, but the static branch may group notes another way (for example by tag or by shared key phrase), and that should be scored with the same harness before concluding.

With the app's default settings (no fixed number of groups, groups of three or more) the model produced five themes covering 28 of 41 notes, purity 0.61 counting ungrouped notes as misses:

- "client · proposal" (7 notes), "deep work" (6), "run · week" (6), "lisbon · flights" (5), "works weekends · call" (4).

### Hinted tasks

The detector compares a note with 16 example sentences of situations that need action and 16 plain statements. The examples, the scoring method and the threshold were written and chosen without the shared evaluation set: a separate 30-sentence development set (`tests/fixtures/semanticExtras.ts`) was used for the choice, then the detector was applied once to the shared set.

- Development set at the chosen setting: precision 0.85, recall 0.73.
- Shared set: catches 3 of the 5 hinted tasks (hotel not confirmed, vendor not answered, dripping tap), misses 2 (medication running low, overdue library book), adds no false positives. Overall precision 0.90, recall 0.90.

This clears the bar of 0.89 precision, but treat it with caution:

- There are only five hinted tasks. One of the three catches scores 0.06 against a threshold of 0.05.
- Lowering the threshold from 0.05 to 0.025 adds two false positives on the shared set (precision 0.83).
- Both test sets are about half tasks. In real notes, plain statements far outnumber hinted tasks. Taking the error rates seen here (about 6% of statements flagged, about 70% of hinted tasks caught) and assuming 1 note in 20 is a hinted task, roughly 4 in 10 hints would be right. That is an estimate, not a measurement.

Hinted tasks are therefore given a low confidence (at most 0.45, below every explicit rule) and should be shown as suggestions, not as tasks.

### Same task in different words

On 18 task titles written for this test (6 duplicate pairs plus 6 different tasks that look similar):

| Method | Duplicates found | Wrong merges |
|---|---|---|
| Static, same words in any order | 0 of 6 | 0 |
| Static, word overlap at or above 0.5 | 1 of 6 | 3 |
| Model, cosine at or above 0.70 | 4 of 6 | 1 |
| **Model, cosine at or above 0.75 (chosen)** | **3 of 6** | **0** |

No threshold separates everything: "Book flights to Lisbon" and "Book a hotel in Lisbon" (different tasks) score 0.71, above two true duplicates at 0.63. The threshold is set high because merging two different tasks hides one of them. It was chosen on this same small set, so the numbers are optimistic.

## Costs

| Cost | Measured |
|---|---|
| Model files on disk | 23.7 MB (model 22.97 MB, tokenizer 0.71 MB) |
| Runtime shipped with the app | 14.3 MB WebAssembly file (3.7 MB gzipped), 0.48 MB worker script |
| Main web chunk | 1,432.22 kB before, 1,453.59 kB after (+21 kB) |
| First load including download (Node) | 10.1 s |
| Load from cache | 0.12 s in Node; 0.14 s in the browser worker; 0.55 s from bundled files with no cache |
| One note | 0.9 to 1.1 ms in Node (native); 5.2 ms in the browser (WebAssembly, one thread) |
| 1,000 notes | 0.8 s in Node; 8.9 s in the browser, in the background |
| Main thread while embedding in the browser | longest pause 12 ms |
| Memory (Node process) | 93 MB before load, 179 MB after, 228 MB after 1,000 notes |
| Comparing all pairs among 1,000 stored vectors | 0.16 to 0.19 s in plain JavaScript |
| Stored vector | 2,048 characters per note (about 20 MB per 10,000 notes) |

Notes on these numbers:

- Node uses the native runtime, the browser uses WebAssembly. The Node build of the library cannot run the WebAssembly backend, so the browser figures were taken in Chrome against the production build of the app, by driving the same worker the app uses.
- The page was not cross-origin isolated, so the browser used one thread. That is the realistic default.
- Not measured: a genuinely low-end machine, browser memory, and the first download time in the browser. A CPU four to five times slower per core would take roughly 25 ms per note and 40 seconds per 1,000 notes, in the background. This is an estimate.
- Embedding happens once per note and again only when its words change. An unchanged workspace costs nothing after the first pass.

`bge-small-en-v1.5` was also run through the same test: 34 MB, about twice as slow, similar results at its own best threshold (3 of 5 pairs with no false links at 0.70; 4 of 5 with 1 to 2 false links at 0.60 to 0.65). Its similarity scores sit in a much narrower band, so every threshold would need re-tuning. It is not worth the extra size here.

## Failure modes observed

- **Download failed once.** The first evaluation run died with a connection timeout to huggingface.co; the retry worked. In the app this shows as "could not be loaded", the engine carries on without the model, and the load is retried after five minutes.
- **Thresholds are specific to the model.** 0.82 finds nothing with MiniLM; 0.45 with bge-small links 295 of 820 pairs. Changing the model means re-running the sweep.
- **Groups by kind of situation as well as subject.** The "client · proposal" theme also contains the unconfirmed hotel and the email to the landlord: all are about waiting on someone.
- **Theme names are sometimes poor.** They come from key phrases in the notes; "works weekends · call" and "run · week" are not names a person would choose. The model cannot write a better one.
- **Missed hints with no obvious reason.** "Running low on the blood pressure medication" scores below zero although "We are almost out of printer ink" is among the examples.
- **Library defaults are unsuitable.** Transformers.js fetches its runtime from a public CDN and bundles a 27 MB WebGPU-capable file. The web build now ships the 14 MB CPU-only runtime itself (see `apps/web/vite.config.ts` and `src/ai/embedder.worker.ts`).
- **English only**, like the rule-based detector. Long notes are cut at about 1,200 characters.

Risks not yet seen but worth knowing:

- The web build saves the whole database to IndexedDB after every write. Vectors add about 2 kB per note, so a large workspace makes each save heavier.
- Related-note search runs on the main thread. It is capped at 300 recent notes against all notes; at 10,000 notes that is roughly a second of work and should move into the worker.

## Desktop app and the content security policy

The desktop shell only allows connections to itself, so it cannot download the model from Hugging Face. Two options:

1. **Bundle the model as app assets (recommended, implemented).** `pnpm --filter @hecate/web fetch-model` downloads the four model files into `apps/web/public/models/` (ignored by git). They are then served from the app's own origin, the policy stays as strict as it is, and the feature works offline from the first launch. On desktop the model source defaults to `/models/`. The installer grows by about 37 MB (model plus runtime).
2. **Relax `connect-src`** to allow huggingface.co and the hosts it redirects downloads to. This keeps the installer small but opens the shell to outside hosts, makes first use depend on the network, and the redirect hosts have changed over time. Not recommended.

Status: bundled mode was verified in the browser against the production build (loads in 0.55 s, same similarity scores, a wrong folder fails cleanly). It was **not** run inside the actual Tauri shell. `fetch-model` is not yet part of the desktop build command, so a desktop build without it has the toggle but no model; the toggle then reports that the model could not be loaded. Adding it to `beforeBuildCommand` is a one-line change, left for the owner because it makes desktop builds download 23 MB.

The model source can also be set with the `coachLocalModelUrl` setting (a folder or URL containing `Xenova/all-MiniLM-L6-v2/...`), for example a self-hosted copy for the web build.

## Would a tiny text generator add anything?

Not built, by agreement. Assessment:

What a generator could add that embeddings cannot is writing: a theme name better than key phrases, a one-line summary of a group of notes, and turning a hinted note ("The tap is still dripping") into an instruction ("Call a plumber about the kitchen tap").

Why it is not worth it now:

- **Size and hardware.** The candidates (Gemma 3 270M, SmolLM2-360M, Qwen2.5-0.5B) are 200 to 500 MB quantized, ten to twenty times this model. On plain CPU through WebAssembly they produce a few words per second on an ordinary laptop; usable speed needs WebGPU, which low-end machines often lack or run badly.
- **Reliability.** Models this small drift off the instruction, repeat themselves and state things that are not in the notes. In a coach that quotes the user's own notes back, an invented detail is worse than a clumsy label. Every output would need the same checks the engine already applies to cloud wording (`wording/validate.ts`), and a template fallback when the check fails, which is the current behaviour anyway.
- **Small gain.** The two weakest spots found here are theme names and hint titles. Both have cheaper fixes: name a theme by its most central note (already computed, first in `Theme.nodeIds`), and show a hint as the note's own words under a "Does this need doing?" card.
- **No fallback to a larger model.** When this was written the engine could also call Ollama or a cloud provider. That path has since been removed, so written (reworded) summaries are simply not offered.

Revisit if browsers ship a small built-in model without the 22 GB disk requirement, or if a model under about 100 MB proves reliable at single-sentence rewriting on CPU.

## What was built

- `packages/reflection/src/embeddings/`: the `Embedder` interface and `FakeEmbedder`; vector helpers (cosine, centroid, nearest centroid, agglomerative and k-means clustering, both deterministic); `EmbeddingStore` over the existing `node_embedding` table; related notes, themes, hinted tasks, de-duplication; `SemanticIndex`, which ties them together and reports "nothing" whenever the model is unavailable. No browser or model dependency.
- Engine hooks, kept small for merging: `setEmbedder`, `getSemanticIndex`, `syncEmbeddings` and one non-blocking call in `refresh` (`engine.ts`); an optional `connectionFinder` (`candidates/generators.ts`). Related notes feed the existing "connect" cards. Themes, hinted tasks and de-duplication are available through `SemanticIndex` (`themes()`, `tasks()`) but not yet shown anywhere: the cards and summaries that would use them are being rewritten on the static branch.
- `apps/web`: `src/ai/embedder.worker.ts` (model in a Web Worker, loaded on first use), `src/ai/localEmbedder.ts`, `src/ai/localModel.ts` (applies the setting, embeds 64 notes at a time in the background), the `coachLocalModel` setting and its toggle in Settings, `scripts/fetch-model.mjs`.
- Tests: 20 unit tests with the fake embedder (`tests/embeddings.test.ts`), run by default; the real-model evaluation (`tests/modelEval.test.ts`), skipped unless `HECATE_EVAL_MODEL=1`.

Design choices worth knowing:

- **Vectors are stored as base64 text** in the `vec` column. The desktop adapter passes parameters as JSON, where bytes do not survive, and returns real BLOBs as number arrays. Text round-trips unchanged on both adapters. The reader also accepts bytes and number arrays.
- **Privacy.** Only notes that pass `EligibilityChecker` are embedded. Eligibility is checked again when vectors are read, and vectors of notes that become private, excluded or deleted are removed at the next sync. Note text goes to the worker by message and nowhere else; the only network requests are for model files.
- **If the model fails**, the engine uses word overlap as before; a test confirms the day's cards are identical to an engine with no model attached.

## Limits of this evaluation

- 41 notes, 5 paraphrase pairs and 5 hinted tasks. One note either way moves a score by 0.2. The direction of each result is clear; the exact figures are not.
- The related-notes threshold was tuned on the shared set, as agreed. The de-duplication threshold was tuned on its own small set. Only the hinted-task threshold was chosen on separate data.
- The extra fixtures for hints and duplicates were written alongside the feature, by its author. The static branch's own grouping and de-duplication should be run through the same harness before the final decision.
