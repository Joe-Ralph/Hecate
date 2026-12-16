import { StorageAdapter } from '@hecate/storage';
import { generateUlid } from '@hecate/core';
import { AiProvider } from '@hecate/ai';
import {
  ReflectionEngine,
  Reflection,
  UserAction,
  Rollup,
  Mute,
  KindStats,
  ReflectionKind,
  Candidate,
} from './types';
import { EngineConfig, DEFAULT_CONFIG } from './config';
import { SignalCoordinator } from './signals/coordinator';
import { CandidateGenerator } from './candidates/generators';
import { computeCandidateScore, ScoreContext, ScoredCandidate } from './scoring/score';
import { selectSlotsAndReserve } from './scoring/select';
import { generateTemplateWording } from './wording/templates';
import { generateWording } from './wording/prompts';
import { MuteManager } from './feedback/mutes';
import { EventLogger } from './feedback/events';
import { PreferenceLearner } from './feedback/learn';
import { RollupBuilder } from './rollups/build';
import { SeededRNG } from './scoring/bandit';
import { EVERGREEN_LIBRARY, filterEvergreenLibrary } from './evergreen/library';
import { dislikeKey } from './scoring/score';
import { detectAction, actionSignature, ActionItem } from './text/actions';
import { TaskWriter } from './tasks';
import { FeedbackKeys } from './feedback/learn';
import { Embedder } from './embeddings/embedder';
import { SemanticIndex } from './embeddings/semantic';
import type { EmbeddingSyncOptions, EmbeddingSyncResult } from './embeddings/store';

export interface EngineUndoState {
  skippedReflection: Reflection;
  replacementReflection: Reflection;
  learningDelta?: { deltaAlpha: number; deltaBeta: number; keys: FeedbackKeys };
  addedMuteIds: string[];
  /** What the skip did to the task node created for the card, if anything. */
  taskNodeChange?: { nodeId: string; change: 'trashed' | 'done' };
  timestamp: number;
}

/** A skip that says "I do not want this", as opposed to "not now" or "already did it". */
export function isDislike(reason?: string | null): boolean {
  return !reason || reason === 'not_relevant' || reason === 'not_interested';
}

export class DefaultReflectionEngine implements ReflectionEngine {
  private coordinator: SignalCoordinator;
  private candidateGen: CandidateGenerator;
  private mutes: MuteManager;
  private events: EventLogger;
  private learner: PreferenceLearner;
  private rollupBuilder: RollupBuilder;
  private tasks: TaskWriter;

  private listeners = new Map<string, Set<(p: any) => void>>();
  private undoStack: EngineUndoState[] = [];
  private consecutiveSkipsToday = 0;

  private config: EngineConfig;
  /** Present only while an on-device embedder is attached. */
  private semantic: SemanticIndex | null = null;

  constructor(
    private adapter: StorageAdapter,
    private provider?: AiProvider,
    config: Partial<EngineConfig> = {},
    private rng: SeededRNG = new SeededRNG()
  ) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.coordinator = new SignalCoordinator(adapter, this.config);
    this.candidateGen = new CandidateGenerator(adapter, this.config);
    this.mutes = new MuteManager(adapter);
    this.events = new EventLogger(adapter);
    this.learner = new PreferenceLearner(adapter);
    this.rollupBuilder = new RollupBuilder(adapter);
    this.tasks = new TaskWriter(adapter);
  }

  on(event: 'changed' | 'wording-upgraded' | 'run-failed', cb: (p: unknown) => void): () => void {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event)!.add(cb);
    return () => this.listeners.get(event)?.delete(cb);
  }

  private emit(event: string, payload?: any) {
    const cbs = this.listeners.get(event);
    if (cbs) {
      for (const cb of cbs) {
        try {
          cb(payload);
        } catch {}
      }
    }
  }

  configure(config: Partial<EngineConfig>): void {
    // The generator and coordinator share this object, so mutate it in place
    Object.assign(this.config, config);
  }

  /**
   * Attaches (or with null, detaches) an on-device embedding model. Optional:
   * without one, or if it fails, the engine behaves as it always has.
   */
  setEmbedder(embedder: Embedder | null): void {
    const semantic = embedder ? new SemanticIndex(this.adapter, embedder) : null;
    this.semantic = semantic;
    this.candidateGen.connectionFinder = semantic ? (now) => semantic.findConnections(now) : undefined;
    this.candidateGen.duplicateFilter = semantic
      ? (candidates) => semantic.dropDuplicates(candidates, (c) => c.sourceNodeIds[0])
      : undefined;
    // Summaries name themes grouped by meaning when the model is available.
    // Hinted-task detection by the model is deliberately not wired in: on the
    // evaluation it was too fragile to create tasks from.
    this.rollupBuilder.themeFinder = semantic
      ? async (startAt, endAt) => {
          const days = Math.max(1, Math.ceil((endAt - startAt) / (24 * 60 * 60 * 1000)));
          // A pair of notes is a coincidence, not a theme of the period; and a
          // label built around a number ("4am three") names a detail, not a topic.
          const themes = await semantic.themes(endAt, days, { minSize: 3 });
          const labels = themes
            .sort((x, y) => y.nodeIds.length - x.nodeIds.length)
            .map((t) => t.phrases.find((p) => !/\d/.test(p)))
            .filter((p): p is string => Boolean(p));
          return [...new Set(labels)];
        }
      : undefined;
  }

  /** Themes, hinted tasks and related notes by meaning; null when no embedder is attached. */
  getSemanticIndex(): SemanticIndex | null {
    return this.semantic;
  }

  /** Embeds new and changed notes within a budget. Resolves to null without a working model. */
  async syncEmbeddings(opts?: EmbeddingSyncOptions): Promise<EmbeddingSyncResult | null> {
    return this.semantic ? this.semantic.sync(opts) : null;
  }

  markNodeDirty(nodeId: string): void {
    this.coordinator.markDirty(nodeId).catch(() => {});
  }

  markNodeOpened(nodeId: string): void {
    this.coordinator.markOpened(nodeId).catch(() => {});
  }

  async getToday(): Promise<Reflection[]> {
    const rows = await this.adapter.query<any>(
      `SELECT * FROM reflection
       WHERE status IN ('shown', 'started') AND slot IS NOT NULL
       ORDER BY slot ASC`
    );

    if (rows.length === 0) {
      return this.refresh({ reason: 'open' });
    }

    return rows.map((r) => this.parseReflection(r));
  }

  async refresh(opts: { reason?: 'open' | 'manual' | 'settings' } = {}): Promise<Reflection[]> {
    const now = Date.now();
    const runId = generateUlid();

    // 1. Recompute dirty signals
    await this.coordinator.recomputeDirty(200, now);

    // Embedding runs beside the refresh, never in its way; this run uses the vectors already stored
    void this.semantic?.sync();

    // 2. Generate candidates
    const candidates = await this.candidateGen.generateAll(now);

    // 3. Build ScoreContext
    const activeMutes = await this.mutes.getActiveMutes(now);
    const mutedNodeIds = new Set(activeMutes.filter((m) => m.scope === 'node').map((m) => m.target_id));
    const mutedTopicIds = new Set(activeMutes.filter((m) => m.scope === 'topic').map((m) => m.target_id));
    const mutedKinds = new Set(activeMutes.filter((m) => m.scope === 'kind').map((m) => m.target_id));
    const mutedEvergreenIds = new Set(activeMutes.filter((m) => m.scope === 'evergreen').map((m) => m.target_id));
    const mutedSignatures = new Set(activeMutes.filter((m) => m.scope === 'signature').map((m) => m.target_id));
    const dislikeCounts = await this.loadDislikeCounts();

    const weights = await this.learner.getAllWeights();

    // Shown titles last 14 days
    const fourteenDaysAgo = now - 14 * 24 * 60 * 60 * 1000;
    const prevShown = await this.adapter.query<{
      title: string;
      kind: string;
      source_node_ids: string;
      shown_at: number | null;
    }>('SELECT title, kind, source_node_ids, shown_at FROM reflection WHERE created_at >= ?', [fourteenDaysAgo]);
    const shownTitlesLast14Days = prevShown.map((p) => p.title);

    const sevenDaysAgo = now - 7 * 24 * 60 * 60 * 1000;
    const shownKindSourcesLast7Days = new Set<string>();
    const actionItemCooldown = now - 20 * 60 * 60 * 1000;
    for (const p of prevShown) {
      // An action item that was shown but did not become a task (daily cap,
      // low confidence) may come back the next day; one that only sat in the
      // reserve was never seen and is not held back at all.
      if (p.kind === 'action_item' && !(p.shown_at && Number(p.shown_at) >= actionItemCooldown)) continue;
      if (p.source_node_ids) {
        try {
          const sIds = JSON.parse(p.source_node_ids);
          for (const s of sIds) {
            shownKindSourcesLast7Days.add(`${p.kind}:${s}`);
          }
        } catch {}
      }
    }

    const scoreCtx: ScoreContext = {
      preferenceWeights: weights,
      mutedNodeIds,
      mutedTopicIds,
      mutedKinds,
      mutedEvergreenIds,
      mutedSignatures,
      dislikeCounts,
      snoozedSourceIds: new Map(),
      shownTitlesLast14Days,
      shownKindSourcesLast7Days,
      availableMinutes: this.config.maxDurationMin,
      now,
      rng: this.rng,
    };

    // 4. Score all candidates
    const scoredList: ScoredCandidate[] = [];
    for (const c of candidates) {
      const sc = computeCandidateScore(c, scoreCtx);
      if (sc) scoredList.push(sc);
    }

    // Total eligible nodes
    const eligibleCountRow = await this.adapter.query<{ count: number }>(
      'SELECT count(*) as count FROM node_signal'
    );
    const totalEligible = Number(eligibleCountRow[0]?.count || 0);

    // 5. Select slots and reserve using MMR
    const selection = selectSlotsAndReserve(scoredList, {
      slotsCount: this.config.slots,
      reserveCount: this.config.reserve,
      mmrLambda: this.config.mmrLambda,
      totalEligibleNodes: totalEligible,
    });

    // 6. Expire previous unresolved reflections
    //    (the old reserve goes too: it is rebuilt below from current notes)
    await this.adapter.execute(
      "UPDATE reflection SET status = 'expired' WHERE (status IN ('shown', 'queued') AND slot IS NOT NULL) OR (status = 'queued' AND slot IS NULL)"
    );

    // 7. Insert new slots and reserve
    const visibleReflections: Reflection[] = [];

    // Visible slots (1 to 4)
    for (let i = 0; i < selection.slots.length; i++) {
      const sc = selection.slots[i];
      const wording = generateTemplateWording(sc.candidate);
      const rId = generateUlid();

      const ref: Reflection = {
        id: rId,
        kind: sc.candidate.kind,
        status: 'shown',
        slot: i + 1,
        title: wording.title,
        rationale: wording.rationale,
        steps: wording.steps,
        category: sc.candidate.category,
        durationMin: sc.candidate.durationMin,
        sourceNodeIds: sc.candidate.sourceNodeIds,
        evergreenId: sc.candidate.evergreenId,
        wording: 'template',
        score: sc.score,
        scoreBreakdown: sc.breakdown,
        createdAt: now,
        shownAt: now,
      };

      await this.insertReflection(ref, runId);
      await this.events.logEvent({ reflectionId: rId, type: 'shown', now });
      visibleReflections.push(ref);
    }

    // 7b. Visible action items become real tasks under today's day node
    for (let i = 0; i < visibleReflections.length; i++) {
      await this.maybeAutoCreateTask(
        visibleReflections[i],
        Number(selection.slots[i].candidate.facts?.confidence ?? 0),
        now
      );
    }

    // Reserve slots (slot = null, status = 'queued')
    for (let i = 0; i < selection.reserve.length; i++) {
      const sc = selection.reserve[i];
      const wording = generateTemplateWording(sc.candidate);
      const rId = generateUlid();

      const ref: Reflection = {
        id: rId,
        kind: sc.candidate.kind,
        status: 'queued',
        slot: null,
        title: wording.title,
        rationale: wording.rationale,
        steps: wording.steps,
        category: sc.candidate.category,
        durationMin: sc.candidate.durationMin,
        sourceNodeIds: sc.candidate.sourceNodeIds,
        evergreenId: sc.candidate.evergreenId,
        wording: 'template',
        score: sc.score,
        scoreBreakdown: sc.breakdown,
        createdAt: now,
      };

      await this.insertReflection(ref, runId);
    }

    // 8. Background wording upgrade (Section 9.2) if AI is available
    if (this.provider && this.config.aiEnabled) {
      this.upgradeWordingInBackground(visibleReflections, selection.slots.map((s) => s.candidate));
    }

    this.emit('changed');
    return visibleReflections;
  }

  private async upgradeWordingInBackground(reflections: Reflection[], candidates: Candidate[]) {
    for (let i = 0; i < Math.min(reflections.length, candidates.length); i++) {
      const ref = reflections[i];
      const cand = candidates[i];
      // An action item's title is the user's own words; it is never reworded
      if (cand.kind === 'evergreen' || cand.kind === 'action_item') continue;

      try {
        const { result, wording } = await generateWording(cand, this.provider);
        if (wording === 'llm') {
          await this.adapter.execute(
            `UPDATE reflection SET title = ?, rationale = ?, steps = ?, wording = 'llm' WHERE id = ? AND status = 'shown'`,
            [result.title, result.rationale, JSON.stringify(result.steps), ref.id]
          );
          this.emit('wording-upgraded', { id: ref.id });
        }
      } catch {}
    }
  }

  private async insertReflection(ref: Reflection, runId: string) {
    await this.adapter.execute(
      `INSERT INTO reflection (
        id, kind, status, slot, title, rationale, steps, category, duration_min,
        source_node_ids, evergreen_id, score, score_breakdown, wording, run_id,
        created_at, shown_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        ref.id,
        ref.kind,
        ref.status,
        ref.slot,
        ref.title,
        ref.rationale,
        JSON.stringify(ref.steps),
        ref.category,
        ref.durationMin,
        JSON.stringify(ref.sourceNodeIds),
        ref.evergreenId || null,
        ref.score,
        JSON.stringify(ref.scoreBreakdown || {}),
        ref.wording,
        runId,
        ref.createdAt || Date.now(),
        ref.shownAt || null,
      ]
    );
  }

  async act(id: string, action: UserAction): Promise<{ replacement?: Reflection; undoToken?: string }> {
    const now = Date.now();
    const rows = await this.adapter.query<any>('SELECT * FROM reflection WHERE id = ?', [id]);
    if (rows.length === 0) return {};

    const current = this.parseReflection(rows[0]);
    const currentSlot = current.slot;

    if (action.type === 'start') {
      await this.adapter.execute("UPDATE reflection SET status = 'started' WHERE id = ?", [id]);
      await this.events.logEvent({ reflectionId: id, type: 'start', now });
      this.emit('changed');
      return {};
    }

    if (action.type === 'done') {
      const keys = await this.feedbackKeys(current);
      await this.adapter.execute(
        "UPDATE reflection SET status = 'done', resolved_at = ? WHERE id = ?",
        [now, id]
      );
      await this.events.logEvent({
        reflectionId: id,
        type: 'done',
        payload: { notes: action.notes },
        now,
      });

      // Apply learning update
      await this.learner.applyDone(keys, now);

      // The task created for this card is done as well
      if (current.kind === 'action_item' && current.savedNodeId) {
        await this.tasks.setDone(current.savedNodeId, true);
      }

      // Notes are kept as a child of the source note
      if (action.notes && current.sourceNodeIds[0]) {
        await this.tasks.addChildNote(current.sourceNodeIds[0], action.notes);
      }

      // Mark source node dirty to recalculate maturity rung
      if (current.sourceNodeIds[0]) {
        this.coordinator.markDirty(current.sourceNodeIds[0]);
      }

      this.consecutiveSkipsToday = 0;
      this.emit('changed');
      return {};
    }

    if (action.type === 'skip') {
      this.consecutiveSkipsToday++;
      const keys = await this.feedbackKeys(current);

      // 1. Mark card skipped
      await this.adapter.execute(
        "UPDATE reflection SET status = 'skipped', resolved_at = ?, skip_reason = ? WHERE id = ?",
        [now, action.reason || null, id]
      );
      await this.events.logEvent({
        reflectionId: id,
        type: 'skip',
        reason: action.reason,
        now,
      });

      // 2. Apply learning update
      const learningDelta = await this.learner.applySkip(keys, action.reason, now);

      // 3. Mutes. A dislike mutes the item for a while; once it has been
      //    disliked often enough (once, for an action item) it is muted for good.
      const addedMuteIds: string[] = [];
      const targetId = current.sourceNodeIds[0] || current.evergreenId;
      const scope = current.sourceNodeIds[0] ? 'node' : 'evergreen';
      const disliked = isDislike(action.reason);
      const isActionItem = current.kind === 'action_item';

      if (disliked && targetId) {
        const count = (await this.loadDislikeCounts()).get(dislikeKey(current)) || 0;
        const banned = count >= (isActionItem ? 1 : this.config.dislikeBanThreshold);
        if (banned) {
          addedMuteIds.push(
            await this.mutes.addMute({ scope, targetId, until: null, reason: 'dislike_ban', now })
          );
          const signature = isActionItem ? actionSignature(current.title) : '';
          if (signature) {
            // The same task worded the same way in another note stays away too
            addedMuteIds.push(
              await this.mutes.addMute({
                scope: 'signature',
                targetId: signature,
                until: null,
                reason: 'dislike_ban',
                now,
              })
            );
          }
        } else if (action.reason === 'not_relevant') {
          addedMuteIds.push(
            await this.mutes.addMute({
              scope,
              targetId,
              until: now + (this.config.skipMuteNodeDays || 30) * 24 * 60 * 60 * 1000,
              reason: 'skip_not_relevant',
              now,
            })
          );
        } else if (!action.reason) {
          addedMuteIds.push(
            await this.mutes.addMute({
              scope,
              targetId,
              until: now + 14 * 24 * 60 * 60 * 1000,
              reason: 'skip_no_reason',
              now,
            })
          );
        }
      }
      // "Not interested" silences the whole category. Not for action items:
      // those are the user's own to-dos and the item itself is already banned.
      if (action.reason === 'not_interested' && !isActionItem) {
        addedMuteIds.push(
          await this.mutes.addMute({
            scope: 'topic',
            targetId: current.category,
            until: null,
            reason: 'skip_not_interested',
            now,
          })
        );
      }

      // 4. The task node created for an action item follows the verdict
      let taskNodeChange: EngineUndoState['taskNodeChange'];
      if (isActionItem && current.savedNodeId) {
        if (disliked) {
          await this.tasks.trash(current.savedNodeId);
          taskNodeChange = { nodeId: current.savedNodeId, change: 'trashed' };
        } else if (action.reason === 'already_did') {
          await this.tasks.setDone(current.savedNodeId, true);
          taskNodeChange = { nodeId: current.savedNodeId, change: 'done' };
        }
      }

      // 5. Promote best replacement from reserve into slot
      const replacement = await this.promoteReplacement(current, currentSlot, now);

      // 6. Store undo state
      const undoToken = generateUlid();
      if (replacement) {
        this.undoStack.push({
          skippedReflection: current,
          replacementReflection: replacement,
          learningDelta: { ...learningDelta, keys },
          addedMuteIds,
          taskNodeChange,
          timestamp: now,
        });
      }

      this.emit('changed');
      return { replacement, undoToken };
    }

    if (action.type === 'undo') {
      const lastUndo = this.undoStack.pop();
      if (lastUndo && now - lastUndo.timestamp <= 5000) {
        // Restore skipped card (this also takes its dislike back)
        await this.adapter.execute(
          `UPDATE reflection SET status = 'shown', resolved_at = NULL, skip_reason = NULL, slot = ? WHERE id = ?`,
          [lastUndo.skippedReflection.slot, lastUndo.skippedReflection.id]
        );

        // Return replacement to reserve
        await this.adapter.execute(
          `UPDATE reflection SET status = 'queued', slot = NULL WHERE id = ?`,
          [lastUndo.replacementReflection.id]
        );

        // Reverse learning delta
        if (lastUndo.learningDelta) {
          const { deltaAlpha, deltaBeta, keys } = lastUndo.learningDelta;
          if (deltaAlpha !== 0 || deltaBeta !== 0) {
            for (const key of [keys.kindKey, keys.kindTagKey, keys.itemKey]) {
              if (key) await this.learner.adjustWeight(key, -deltaAlpha, -deltaBeta, now);
            }
          }
        }

        // Remove mutes the skip added
        for (const muteId of lastUndo.addedMuteIds) {
          await this.mutes.unmute(muteId);
        }

        // Bring the task node back to how it was
        if (lastUndo.taskNodeChange) {
          const { nodeId, change } = lastUndo.taskNodeChange;
          if (change === 'trashed') await this.tasks.restore(nodeId);
          else await this.tasks.setDone(nodeId, false);
        }

        await this.events.logEvent({
          reflectionId: lastUndo.skippedReflection.id,
          type: 'undo',
          now,
        });

        this.emit('changed');
        return { replacement: lastUndo.skippedReflection };
      }
      return {};
    }

    if (action.type === 'snooze') {
      await this.adapter.execute(
        "UPDATE reflection SET status = 'snoozed', snoozed_until = ?, slot = NULL WHERE id = ?",
        [action.until, id]
      );
      await this.events.logEvent({ reflectionId: id, type: 'snooze', now });
      await this.learner.adjustWeight(`kind:${current.kind}`, 0, 0.1, now);

      const replacement = await this.promoteReplacement(current, currentSlot, now);
      this.emit('changed');
      return { replacement };
    }

    if (action.type === 'save_as_node') {
      // Already saved (by hand or automatically): nothing to do
      if (current.savedNodeId) return {};
      await this.saveAsTask(current, now);
      await this.events.logEvent({ reflectionId: id, type: 'save', now });
      this.emit('changed');
      return {};
    }

    return {};
  }

  private async promoteReplacement(
    skipped: Reflection,
    slot: number | null,
    now: number
  ): Promise<Reflection | undefined> {
    if (slot === null) return undefined;

    // Fetch reserve candidates from DB
    const reserveRows = await this.adapter.query<any>(
      "SELECT * FROM reflection WHERE status = 'queued' AND slot IS NULL ORDER BY score DESC"
    );

    const activeMutes = await this.mutes.getActiveMutes(now);
    const mutedNodes = new Set(activeMutes.filter((m) => m.scope === 'node').map((m) => m.target_id));
    const mutedTopics = new Set(activeMutes.filter((m) => m.scope === 'topic').map((m) => m.target_id));
    const mutedKinds = new Set(activeMutes.filter((m) => m.scope === 'kind').map((m) => m.target_id));
    const mutedEvergreens = new Set(activeMutes.filter((m) => m.scope === 'evergreen').map((m) => m.target_id));
    const mutedSignatures = new Set(activeMutes.filter((m) => m.scope === 'signature').map((m) => m.target_id));

    // Reserve action items whose note no longer asks for anything are stale
    const staleActionItems = new Set<string>();
    for (const r of reserveRows) {
      if (r.kind !== 'action_item') continue;
      const detected = await this.detectFromSource(this.parseReflection(r));
      if (!detected) staleActionItems.add(r.id);
    }

    // Filter out rows violating mutes
    const validReserveRows = reserveRows.filter((r) => {
      if (mutedKinds.has(r.kind)) return false;
      if (staleActionItems.has(r.id)) return false;
      if (r.kind === 'action_item' && mutedSignatures.has(actionSignature(r.title || ''))) return false;
      if (r.category && mutedTopics.has(r.category)) return false;
      if (r.evergreen_id && mutedEvergreens.has(r.evergreen_id)) return false;
      const sIds = r.source_node_ids ? JSON.parse(r.source_node_ids) : [];
      for (const s of sIds) {
        if (mutedNodes.has(s) || mutedTopics.has(s)) return false;
      }
      return true;
    });

    let bestRow = validReserveRows.find((r) => {
      // Must differ in both kind and source if possible
      const sIds = r.source_node_ids ? JSON.parse(r.source_node_ids) : [];
      const skippedSource = skipped.sourceNodeIds[0];
      const diffKind = r.kind !== skipped.kind;
      const diffSource = !skippedSource || !sIds.includes(skippedSource);
      return diffKind && diffSource;
    });

    if (!bestRow) {
      // Differ in kind or source
      bestRow = validReserveRows.find((r) => {
        const sIds = r.source_node_ids ? JSON.parse(r.source_node_ids) : [];
        const skippedSource = skipped.sourceNodeIds[0];
        return r.kind !== skipped.kind || (!skippedSource || !sIds.includes(skippedSource));
      });
    }

    if (!bestRow && validReserveRows.length > 0) {
      bestRow = validReserveRows[0];
    }

    // Three skips in a row rule (Section 11): 3rd replacement is evergreen
    let replacementRef: Reflection;

    if (this.consecutiveSkipsToday >= 3 || !bestRow) {
      const availableEvergreens = filterEvergreenLibrary(EVERGREEN_LIBRARY, { now }).filter(
        (eg) => !mutedTopics.has(eg.category) && !mutedEvergreens.has(eg.id)
      );
      const evergreen = availableEvergreens[0] || filterEvergreenLibrary(EVERGREEN_LIBRARY, { now })[0];
      const rId = generateUlid();
      replacementRef = {
        id: rId,
        kind: 'evergreen',
        status: 'shown',
        slot,
        title: evergreen.title,
        rationale: 'A daily practice for your well-being.',
        steps: evergreen.steps,
        category: evergreen.category,
        durationMin: evergreen.durationMin,
        sourceNodeIds: [],
        evergreenId: evergreen.id,
        wording: 'template',
        score: 0.5,
        createdAt: now,
        shownAt: now,
      };
      await this.insertReflection(replacementRef, 'replacement');
    } else {
      await this.adapter.execute(
        "UPDATE reflection SET status = 'shown', slot = ?, shown_at = ? WHERE id = ?",
        [slot, now, bestRow.id]
      );
      bestRow.status = 'shown';
      bestRow.slot = slot;
      bestRow.shown_at = now;
      replacementRef = this.parseReflection(bestRow);
      if (replacementRef.kind === 'action_item') {
        const detected = await this.detectFromSource(replacementRef);
        await this.maybeAutoCreateTask(replacementRef, detected?.confidence ?? 0, now);
      }
    }

    await this.events.logEvent({ reflectionId: replacementRef.id, type: 'shown', now });
    return replacementRef;
  }

  /** Runs the detector again on the note an action-item card came from. */
  private async detectFromSource(ref: Reflection): Promise<ActionItem | null> {
    const sourceId = ref.sourceNodeIds[0];
    if (!sourceId) return null;
    const content = await this.tasks.liveContent(sourceId);
    return content === null ? null : detectAction(content);
  }

  /** Creates the task node for a card unless it already has one. */
  private async saveAsTask(ref: Reflection, now: number): Promise<string> {
    if (ref.savedNodeId) return ref.savedNodeId;
    const nodeId = await this.tasks.createTask(ref.title, ref.sourceNodeIds[0], now);
    await this.adapter.execute('UPDATE reflection SET saved_node_id = ? WHERE id = ?', [nodeId, ref.id]);
    ref.savedNodeId = nodeId;
    return nodeId;
  }

  /**
   * Automatic task creation: a visible action item the detector is sure
   * enough about becomes a task node, up to the daily cap.
   */
  private async maybeAutoCreateTask(ref: Reflection, confidence: number, now: number): Promise<void> {
    if (ref.kind !== 'action_item' || ref.savedNodeId || !this.config.autoCreateTasks) return;
    if (confidence < this.config.autoCreateMinConfidence) return;
    try {
      if ((await this.tasks.countCreatedToday(now)) >= this.config.autoCreateTasksPerDay) return;
      await this.saveAsTask(ref, now);
      await this.events.logEvent({ reflectionId: ref.id, type: 'save', payload: { auto: true }, now });
    } catch {
      // A card without its task is still useful; the user can save it by hand
    }
  }

  /**
   * How often each item was disliked, read from the reflection table so
   * that undoing a skip also takes its dislike back.
   */
  private async loadDislikeCounts(): Promise<Map<string, number>> {
    const rows = await this.adapter.query<{ kind: string; source_node_ids: string | null; evergreen_id: string | null }>(
      `SELECT kind, source_node_ids, evergreen_id FROM reflection
       WHERE status = 'skipped'
         AND (skip_reason IS NULL OR skip_reason IN ('not_relevant', 'not_interested'))`
    );
    const counts = new Map<string, number>();
    for (const r of rows) {
      let sources: string[] = [];
      try {
        sources = r.source_node_ids ? JSON.parse(r.source_node_ids) : [];
      } catch {}
      if (!r.evergreen_id && sources.length === 0) continue;
      const key = dislikeKey({ kind: r.kind, sourceNodeIds: sources, evergreenId: r.evergreen_id || undefined });
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return counts;
  }

  /** Preference-weight keys a card's feedback is recorded under. */
  private async feedbackKeys(ref: Reflection): Promise<FeedbackKeys> {
    let kindTagKey: string | undefined;
    if (ref.kind === 'action_item') {
      // Learn per detection rule, so a rule that keeps missing ranks lower
      const rule = (await this.detectFromSource(ref))?.rule;
      kindTagKey = rule ? `kind_tag:action_item|rule:${rule}` : undefined;
    } else if (ref.sourceNodeIds[0]) {
      kindTagKey = `kind_tag:${ref.kind}|#idea`;
    }
    return {
      kindKey: `kind:${ref.kind}`,
      kindTagKey,
      categoryKey: `category:${ref.category}`,
      itemKey: ref.evergreenId ? `evergreen:${ref.evergreenId}` : undefined,
    };
  }

  async explain(id: string): Promise<{ breakdown: Record<string, number>; sources: string[]; sent?: unknown }> {
    const rows = await this.adapter.query<any>('SELECT * FROM reflection WHERE id = ?', [id]);
    if (rows.length === 0) {
      return { breakdown: {}, sources: [] };
    }
    const r = rows[0];
    const breakdown = r.score_breakdown ? JSON.parse(r.score_breakdown) : {};
    const sources = r.source_node_ids ? JSON.parse(r.source_node_ids) : [];
    return { breakdown, sources };
  }

  async getRollups(period: 'day' | 'week' | 'month'): Promise<Rollup[]> {
    if (period === 'day') {
      await this.rollupBuilder.buildDailyRollup();
    } else if (period === 'week') {
      // AI rewording only when the user enabled it; otherwise fully static
      await this.rollupBuilder.buildWeeklyRollup(this.config.aiEnabled ? this.provider : undefined);
    }
    return this.rollupBuilder.getRollups(period);
  }

  async getLearning(): Promise<{ mutes: Mute[]; stats: KindStats[] }> {
    const mutes = await this.mutes.getActiveMutes();

    const kinds: ReflectionKind[] = [
      'seed_to_plan',
      'explore_to_plan',
      'plan_to_start',
      'unblock',
      'close_loop',
      'connect',
      'revisit',
      'pattern',
      'balance',
      'journal',
      'action_item',
      'evergreen',
    ];

    const stats: KindStats[] = [];
    for (const k of kinds) {
      const shownRows = await this.adapter.query<{ count: number }>(
        'SELECT count(*) as count FROM reflection WHERE kind = ?',
        [k]
      );
      const doneRows = await this.adapter.query<{ count: number }>(
        "SELECT count(*) as count FROM reflection WHERE kind = ? AND status = 'done'",
        [k]
      );
      const skipRows = await this.adapter.query<{ count: number }>(
        "SELECT count(*) as count FROM reflection WHERE kind = ? AND status = 'skipped'",
        [k]
      );

      const shownCount = Number(shownRows[0]?.count || 0);
      const doneCount = Number(doneRows[0]?.count || 0);
      const skipCount = Number(skipRows[0]?.count || 0);
      const doneRate = shownCount > 0 ? doneCount / shownCount : 0;

      stats.push({
        kind: k,
        shownCount,
        doneCount,
        skipCount,
        doneRate,
      });
    }

    return { mutes, stats };
  }

  async unmute(muteId: string): Promise<void> {
    await this.mutes.unmute(muteId);
    this.emit('changed');
  }

  async resetLearning(): Promise<void> {
    await this.learner.resetAll();
    await this.mutes.resetAll();
    await this.adapter.execute('DELETE FROM reflection_event');
    this.emit('changed');
  }

  private parseReflection(row: any): Reflection {
    return {
      id: row.id,
      kind: row.kind,
      status: row.status,
      slot: row.slot !== null ? Number(row.slot) : null,
      title: row.title,
      rationale: row.rationale,
      steps: row.steps ? JSON.parse(row.steps) : [],
      category: row.category,
      durationMin: Number(row.duration_min),
      sourceNodeIds: row.source_node_ids ? JSON.parse(row.source_node_ids) : [],
      evergreenId: row.evergreen_id || undefined,
      wording: row.wording || 'template',
      score: Number(row.score),
      scoreBreakdown: row.score_breakdown ? JSON.parse(row.score_breakdown) : undefined,
      createdAt: row.created_at ? Number(row.created_at) : undefined,
      shownAt: row.shown_at ? Number(row.shown_at) : undefined,
      resolvedAt: row.resolved_at ? Number(row.resolved_at) : undefined,
      snoozedUntil: row.snoozed_until ? Number(row.snoozed_until) : undefined,
      skipReason: row.skip_reason || undefined,
      savedNodeId: row.saved_node_id || undefined,
    };
  }
}
