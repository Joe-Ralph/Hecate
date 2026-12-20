import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { MemoryStorageAdapter, HecateDatabase } from '@hecate/storage';
import { DefaultReflectionEngine } from '../src/engine';
import { SeededRNG } from '../src/scoring/bandit';
import { computeCandidateScore, ScoreContext, dislikeKey } from '../src/scoring/score';
import { EngineConfig } from '../src/config';
import { Candidate, Reflection } from '../src/types';
import { actionSignature } from '../src/text/actions';

const baseCtx = (extra: Partial<ScoreContext> = {}): ScoreContext => ({
  preferenceWeights: new Map(),
  mutedNodeIds: new Set(),
  mutedTopicIds: new Set(),
  mutedKinds: new Set(),
  mutedEvergreenIds: new Set(),
  snoozedSourceIds: new Map(),
  shownTitlesLast14Days: [],
  shownKindSourcesLast7Days: new Set(),
  availableMinutes: 30,
  now: Date.now(),
  rng: new SeededRNG(7),
  ...extra,
});

describe('dislike ranking (scoring)', () => {
  const candidate: Candidate = {
    kind: 'revisit',
    sourceNodeIds: ['n1'],
    category: 'learning',
    durationMin: 10,
    facts: { title: 'Notes on sourdough' },
  };

  it('ranks an item lower with every dislike', () => {
    const scoreWith = (count: number) =>
      computeCandidateScore(candidate, baseCtx({ dislikeCounts: new Map([[dislikeKey(candidate), count]]) }))!;
    const s0 = computeCandidateScore(candidate, baseCtx())!;
    const s1 = scoreWith(1);
    const s2 = scoreWith(2);
    expect(s1.score).toBeLessThan(s0.score);
    expect(s2.score).toBeLessThan(s1.score);
    expect(s1.breakdown.dislikePenalty).toBeLessThan(1);
    expect(s0.breakdown.dislikePenalty).toBeUndefined();
  });

  it('counts dislikes per item, not per kind', () => {
    const other = computeCandidateScore(candidate, baseCtx({ dislikeCounts: new Map([['revisit:n2', 3]]) }))!;
    expect(other.score).toBe(computeCandidateScore(candidate, baseCtx())!.score);
  });

  it('drops a candidate whose task wording is muted', () => {
    const task: Candidate = {
      kind: 'action_item',
      sourceNodeIds: ['n9'],
      category: 'work',
      durationMin: 10,
      facts: { title: 'Pay the bill', signature: actionSignature('Pay the bill') },
    };
    expect(computeCandidateScore(task, baseCtx())).not.toBeNull();
    expect(computeCandidateScore(task, baseCtx({ mutedSignatures: new Set([actionSignature('pay bill')]) }))).toBeNull();
  });
});

describe('dislike suppression (engine)', () => {
  let adapter: MemoryStorageAdapter;
  let db: HecateDatabase;

  // After 6 pm an evening wrap-up card takes a slot by design; these tests are about daytime
  afterEach(() => vi.useRealTimers());

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 16, 10, 0, 0));
    adapter = new MemoryStorageAdapter();
    await adapter.init();
    db = await HecateDatabase.create(adapter);
  });

  const makeEngine = (config: Partial<EngineConfig> = {}) =>
    new DefaultReflectionEngine(adapter, config, new SeededRNG(42));
  const actionItems = (list: Reflection[]) => list.filter((r) => r.kind === 'action_item');
  const weight = async (key: string) =>
    (await adapter.query<any>('SELECT alpha, beta FROM preference_weight WHERE key = ?', [key]))[0];
  const mutes = () => adapter.query<any>('SELECT * FROM mute ORDER BY created_at');
  /** Puts an item back on screen as if a later run had picked it again. */
  const showAgain = async (r: Reflection, id: string) => {
    await adapter.execute(
      `INSERT INTO reflection (id, kind, status, slot, title, rationale, steps, category, duration_min,
         source_node_ids, evergreen_id, score, wording, created_at, shown_at)
       VALUES (?, ?, 'shown', 1, ?, '', '[]', ?, ?, ?, ?, 0.5, 'template', ?, ?)`,
      [id, r.kind, r.title, r.category, r.durationMin, JSON.stringify(r.sourceNodeIds), r.evergreenId || null, Date.now(), Date.now()]
    );
    return id;
  };

  it('mutes an evergreen for a while on the first dislike and for good on the second', async () => {
    const engine = makeEngine();
    const card = (await engine.getToday()).find((r) => r.kind === 'evergreen')!;
    expect(card.evergreenId).toBeTruthy();

    await engine.act(card.id, { type: 'skip', reason: 'not_relevant' });
    let rows = (await mutes()).filter((m) => m.scope === 'evergreen' && m.target_id === card.evergreenId);
    expect(rows).toHaveLength(1);
    expect(rows[0].until).not.toBeNull();
    // The per-item weight that scoring reads is now written
    expect((await weight(`evergreen:${card.evergreenId}`)).beta).toBe(3);

    // Time passes, the mute lapses, the item is shown and disliked again
    await adapter.execute('DELETE FROM mute');
    await engine.act(await showAgain(card, 'again-1'), { type: 'skip' });
    rows = (await mutes()).filter((m) => m.scope === 'evergreen' && m.target_id === card.evergreenId);
    expect(rows).toHaveLength(1);
    expect(rows[0].until).toBeNull();
    expect(rows[0].reason).toBe('dislike_ban');

    for (let i = 0; i < 5; i++) {
      const visible = await engine.refresh();
      expect(visible.some((r) => r.evergreenId === card.evergreenId)).toBe(false);
    }
  });

  it('does not count "not now", "too big" or "already did" as dislikes', async () => {
    const engine = makeEngine();
    const [card] = await engine.getToday();
    await engine.act(card.id, { type: 'skip', reason: 'not_now' });
    await engine.act(await showAgain(card, 'again-1'), { type: 'skip', reason: 'too_big' });
    await engine.act(await showAgain(card, 'again-2'), { type: 'skip', reason: 'already_did' });
    expect(await mutes()).toHaveLength(0);
  });

  it('honours dislikeBanThreshold', async () => {
    const engine = makeEngine({ dislikeBanThreshold: 1 });
    const [card] = await engine.getToday();
    await engine.act(card.id, { type: 'skip', reason: 'not_relevant' });
    const rows = await mutes();
    expect(rows).toHaveLength(1);
    expect(rows[0].until).toBeNull();
  });

  it('bans an action item after one dislike, including the same wording in another note', async () => {
    const note = await db.nodes.create({ content: 'I need to book flights to Lisbon' });
    const engine = makeEngine();
    const [item] = actionItems(await engine.refresh());
    expect(item.sourceNodeIds).toEqual([note.id]);

    await engine.act(item.id, { type: 'skip', reason: 'not_relevant' });

    const rows = await mutes();
    expect(rows.filter((m) => m.scope === 'node' && m.target_id === note.id && m.until === null)).toHaveLength(1);
    expect(
      rows.filter((m) => m.scope === 'signature' && m.target_id === actionSignature('Book flights to Lisbon') && m.until === null)
    ).toHaveLength(1);
    // No category mute: the user's other to-dos must keep coming
    expect(rows.some((m) => m.scope === 'topic')).toBe(false);

    // Learned per detection rule
    expect((await weight('kind_tag:action_item|rule:obligation')).beta).toBe(3);

    // Same task, other note, other words in a different order
    await db.nodes.create({ content: 'TODO: book the Lisbon flights' });
    await db.nodes.create({ content: 'Call the dentist to schedule a cleaning' });
    for (let i = 0; i < 4; i++) {
      const items = actionItems(await engine.refresh());
      expect(items.some((r) => /lisbon/i.test(r.title))).toBe(false);
    }
    const all = await adapter.query<any>("SELECT title FROM reflection WHERE kind = 'action_item'");
    expect(all.filter((r) => /lisbon/i.test(r.title))).toHaveLength(1);
    expect(all.some((r) => /dentist/i.test(r.title))).toBe(true);
  });

  it('"not interested" on an action item bans the item, not the whole category', async () => {
    await db.nodes.create({ content: 'I need to book flights to Lisbon' });
    const engine = makeEngine();
    const [item] = actionItems(await engine.refresh());
    await engine.act(item.id, { type: 'skip', reason: 'not_interested' });
    const rows = await mutes();
    expect(rows.map((m) => m.scope).sort()).toEqual(['node', 'signature']);
  });

  it('undo takes the dislike, its mutes and its learning back', async () => {
    await db.nodes.create({ content: 'I need to book flights to Lisbon' });
    const engine = makeEngine();
    const [item] = actionItems(await engine.refresh());

    await engine.act(item.id, { type: 'skip', reason: 'not_relevant' });
    expect((await mutes()).length).toBe(2);

    await engine.act(item.id, { type: 'undo' });
    expect(await mutes()).toHaveLength(0);
    expect((await weight('kind_tag:action_item|rule:obligation')).beta).toBe(2);
    expect((await weight('kind:action_item')).beta).toBe(2);
    const row = (await adapter.query<any>('SELECT status, skip_reason FROM reflection WHERE id = ?', [item.id]))[0];
    expect(row.status).toBe('shown');
    expect(row.skip_reason).toBeNull();
    const visible = await engine.getToday();
    expect(visible.some((r) => r.id === item.id)).toBe(true);
  });

  it('a rule that keeps being disliked ranks its candidates lower', async () => {
    const candidate: Candidate = {
      kind: 'action_item',
      sourceNodeIds: ['n1'],
      category: 'work',
      durationMin: 10,
      facts: { title: 'Visit Rome someday', tags: ['rule:intention'], signature: 'rome visit' },
    };
    const mean = (weights: Map<string, { alpha: number; beta: number }>) => {
      const rng = new SeededRNG(3);
      let total = 0;
      for (let i = 0; i < 300; i++) total += computeCandidateScore(candidate, baseCtx({ preferenceWeights: weights, rng }))!.score;
      return total / 300;
    };
    const disliked = new Map([['kind_tag:action_item|rule:intention', { alpha: 2, beta: 8 }]]);
    expect(mean(disliked)).toBeLessThan(mean(new Map()));
  });
});
