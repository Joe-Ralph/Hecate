# Hecate

A local-first, Tana-style **graph outliner PKM** with supertags, live search, and a coach that reads your notes on your own device. Web app (PWA) with a Tauri v2 desktop/mobile shell. All data lives in SQLite on your device; There is no cloud AI: the coach is static analysis plus an optional small model that runs locally.

## Quick start

```sh
pnpm install
pnpm dev        # web app on http://localhost:5173
pnpm -r build   # production build
pnpm -r test    # vitest suites (storage, query, commands, import/export, …)
```

### Desktop app (Tauri)

Needs Rust (stable) and, on Windows, the MSVC C++ build tools.

```sh
pnpm desktop:dev     # desktop window with hot reload
pnpm desktop:build   # release build + installers
```

The desktop shell (`apps/desktop/src-tauri`) runs the same UI with native pieces in Rust:

- **Storage**: a SQLite file in the app data folder, through `rusqlite` on a single connection (`db.rs`). `tauri-plugin-sql` was not used because its connection pool can split a transaction's statements across connections.
- **Backups**: one automatic copy per day (last 7 kept) in `backups/` beside the database, plus *Back up now…* in Settings.
- **Quick capture**: `Ctrl/Cmd+Shift+Space` opens a small always-on-top window that appends to today's note.
- **Tray**: closing the window hides it to the tray; quit from the tray menu.
- **Deep links**: `hecate://node/<id>` opens that node.

Not built yet: native menu bar, auto-update, native notifications, mobile targets.

## What's in the box

- **Outliner**: infinite nesting, keyboard-first editing, collapse, zoom with breadcrumbs (`Alt+←` to zoom out), drag-and-drop moves (also across panels), multi-select (`Shift+click` / `Shift+↑/↓`) with bulk actions.
- **Supertags**: typed schemas with fields, multi-inheritance (`extends`), multi-tagging, template injection (fields + nested default content), pinned and required fields, auto-initialized values.
- **Fields**: text, options, date, node reference (with `targetTag` restriction), boolean, URL, number (min/max). Required fields warn when empty.
- **Live search nodes**: visual query builder (AND/OR/NOT groups, tag/field/date/text/done/reference/childOf clauses), contextual `$thisNode` queries inside templates, results re-evaluate live on writes (100 ms debounce).
- **Global search**: `Cmd+K` — FTS5 full-text search with prefix matching, exact-title boost, recency ranking, and tag filter chips. `Cmd+Enter` opens a result in a side panel.
- **Views**: List / Table (inline-editable cells, sortable, hide/reorder columns) / Cards (kanban grouped by an options field, drag updates the field) / Calendar (date-field placement, drag to reschedule). View choice persists per node.
- **Daily notes & calendar tab**: auto-created day nodes, `@` natural-language dates, and a calendar page showing the nodes captured per day.
- **Commands**: built-ins (Set date to today, Delay one day/week, Status→Done, Duplicate, Move to…, Copy as Tana Paste) plus custom step-list commands with tag scoping — from the palette, the node hover menu, or the Library.
- **References & backlinks**: `[[` picker, hover preview cards, and an editable "Referenced by" section per panel. Deleting a referenced node asks first and converts incoming refs to plain-text snapshots.
- **Import/export**: lossless JSON dump (export + import with full id remapping), Markdown outlines, and recursive Tana Paste (paste directly into the outliner).
- **Coach**: reads your notes on this device and offers a few small tasks a day, with timers, a feedback loop that stops showing what you dislike, daily/weekly summaries, weekly stats and an optional daily notification. See "Reflection engine" below.
- **Theming & PWA**: warm dark / warm light / system theme, accent color, UI font scale, offline app shell via service worker.
- **Routing**: hash-based routes (`#/today`, `#/panels`, `#/library`, `#/calendar`, `#/graph`, `#/reflections`, `#/trash`, `#/settings`) so browser Back/Forward navigates inside the app.
- **Graph view**: Nebula-style 2D graph with multi-scale force physics (link attraction, repulsion, collision, community attraction/separation), graph-based community detection (weighted Louvain), logarithmic node sizes, thin low-opacity edges, star dust, zoom-progressive labels, settle-and-pause simulation with reheat on interaction, focus mode (click selects, double-click opens), a saved layout that survives edits and restarts (new nodes start beside their neighbours), drag-to-pin with right-click to unpin, and a one-click sample dataset. Layers: `layout.ts` (data), `communities.ts`, `physics.ts`, `layoutStore.ts` (saved positions), `renderer.ts`, `GraphPage.tsx` (interaction).

## Storage engine: `@sqlite.org/sqlite-wasm`

Hecate uses the **official SQLite WASM build** (not sql.js). Decision drivers:

- **FTS5 included** — sql.js ships without FTS5 (`no such module: fts5`, verified), and full-text search is a core feature (REQ-5.4).
- Matches the FRD §2 fixed decision (sqlite-wasm was always the intended engine).
- Runs identically in the browser and in Node (Vitest uses the same adapter, no second engine).

The swap is contained in `packages/storage/src/adapters/memory-adapter.ts` behind the `StorageAdapter` interface; all repositories are engine-agnostic. Persistence uses an IndexedDB binary snapshot (debounced 250 ms after writes) with `sqlite3_serialize`/`sqlite3_deserialize` round-tripping. **Follow-up:** OPFS persistence in a Web Worker (requires async messaging across the adapter layer). FTS5 (`fts_node`) is an external-content table kept in sync by triggers, with a one-time backfill for pre-existing databases.

## Roadmap / implementation phases

- [x] **B0 — Storage engine swap**: sql.js → `@sqlite.org/sqlite-wasm`, IndexedDB persistence preserved, wasm emitted by Vite automatically.
- [x] **A — Navigation**: zoom + breadcrumbs, backlinks section, reference hover previews, real pinned/recent sidebar. (REQ-1.3/1.4/1.5/1.9)
- [x] **B — Global FTS5 search**: trigger-synced `fts_node`, ranked omnibar results, tag filter chips. (REQ-5.4)
- [x] **C — Live search nodes**: query builder, search panels, live re-evaluation, `$thisNode`. (REQ-5.1/5.2)
- [x] **D1 — Outliner depth**: multi-select + bulk bar, drag-and-drop, safe delete with reference confirmation. (REQ-1.2/1.7, §3.3.2)
- [x] **D2 — Supertags & fields**: recursive template injection, non-destructive tag removal, pinned-when-collapsed, URL/number/boolean/nodeRef fields, required badges, multi-extends. (REQ-3.2/3.3/4.3/4.4/4.6)
- [x] **D3 — Commands**: pure executor in `packages/core`, built-ins, custom command editor, tag scoping. (REQ-6.2)
- [x] **D4 — View depth**: editable/sortable tables, kanban field grouping, calendar drag-reschedule, persisted view config. (REQ-5.3)
- [x] **D5 — Import/export**: JSON round-trip with id remap, Markdown, recursive Tana Paste. (REQ-6.3/7.3)
- [x] **D6 — Polish**: theming, PWA, notifications, weekly stats, onboarding tour, settings-key fixes.
- [x] **E — Verification**: 67 tests incl. 20k-node perf smoke (FTS ~2 ms, live query ~3 ms).

### Deliberate deviations & follow-ups

- **Live-search updates** use the store's `version` counter + debounce instead of FRD's per-query dependency sets (measured well under the 150 ms NFR at 20k nodes).
- **File field type** deferred — needs a `FileAdapter` blob store.
- **OPFS worker persistence** deferred (see above).
- **Tauri native/mobile (FRD §6) and Phase-2 sync (§7)** are out of scope for these phases.
- Undo correctness fix included: `UndoStack.undo()` now returns the original operation (it previously returned the inverted op, which the store mis-applied).

## Repository layout

```
apps/web            React + Vite web app (pages, panels, outliner, store)
apps/desktop        Tauri v2 shell
packages/core       Domain logic: types, fractional keys, query compiler, paste, commands, transfer
packages/storage    SQLite adapters, migrations, repositories (nodes, tags, refs, search, settings, ai)
packages/reflection Local reflection engine (rollups, candidates, scoring)
packages/ui         Design system: views, palette, coach rail, components
```

Detailed requirements: `Hecate — Functional Requirements Document.md`. Design system: `Hecate Design System — README.md`. Reflection engine: `Hecate Reflection Engine — README.md`.

### Reflection engine (no cloud AI)

`packages/reflection` reads the text of your notes locally. The earlier cloud AI coach (Anthropic / OpenAI-compatible / Ollama providers, consent and "what was sent" screens, API keys) has been removed: nothing about your notes is sent anywhere.

- **Tasks from notes.** Notes edited in the last 30 days are scanned with English rules (`src/text/actions.ts`): "need to…", "TODO: …", imperatives, deadlines, open questions, things left hanging. Each hit becomes an `action_item` card. Clear ones are also added as a real `#task` under today's day node, linked back to the note (at most 3 a day; switch off under Settings → AI Coach → *Create tasks from notes*). Notes that are private, done, already tasks, or tagged #idea/#goal/#project are left alone.
- **Feedback.** Done completes the task. Skipping with "not relevant", "not interested" or no reason is a dislike: it lowers that item's score, mutes it for a while, and at the second dislike mutes it for good. A task found in a note is banned after one dislike, its node goes to Trash, and the same wording in another note is not proposed again. "Not now", "too big" and "already did" are not dislikes. Undo reverts all of it.
- **Summaries.** Daily and weekly rollups say what the notes were about: key phrases (TF-IDF) as themes, the most central notes (TextRank) as quoted highlights, plus notes touched, tasks completed and to-dos spotted. One row per day and per Monday-start week. With AI consent given, only the weekly text may be reworded by the provider.
- **Tuning.** Defaults live in `src/config.ts` (`actionItemWindowDays`, `autoCreateTasksPerDay`, `autoCreateMinConfidence`, `dislikeBanThreshold`). `tests/fixtures/evalNotes.ts` is a labelled set shared with other approaches; `pnpm --filter @hecate/reflection test` prints precision and recall on it.
# Hecate
