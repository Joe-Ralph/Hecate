import { describe, it, expect, beforeEach } from 'vitest';
import { MemoryStorageAdapter, HecateDatabase } from '@hecate/storage';
import { generateActionItemCandidates } from '../src/candidates/actionItems';
import { DEFAULT_CONFIG } from '../src/config';
import { generateTemplateWording } from '../src/wording/templates';
import { generateWording } from '../src/wording/prompts';
import { actionSignature } from '../src/text/actions';

const DAY = 24 * 60 * 60 * 1000;

describe('action-item candidates', () => {
  let adapter: MemoryStorageAdapter;
  let db: HecateDatabase;

  beforeEach(async () => {
    adapter = new MemoryStorageAdapter();
    await adapter.init();
    db = await HecateDatabase.create(adapter);
  });

  const titles = async (config = DEFAULT_CONFIG) =>
    (await generateActionItemCandidates(adapter, config)).map((c) => c.facts.title as string);

  it('turns a note that asks for something into a candidate with its facts', async () => {
    const note = await db.nodes.create({ content: 'I need to book flights to Lisbon by Friday' });
    await db.nodes.create({ content: 'Flights to Lisbon are cheapest in March' });

    const candidates = await generateActionItemCandidates(adapter);
    expect(candidates).toHaveLength(1);
    const c = candidates[0];
    expect(c.kind).toBe('action_item');
    expect(c.sourceNodeIds).toEqual([note.id]);
    expect(c.facts).toMatchObject({
      title: 'Book flights to Lisbon by Friday',
      rule: 'obligation',
      hasDeadline: true,
      tags: ['rule:obligation'],
      signature: actionSignature('Book flights to Lisbon by Friday'),
    });
    expect(c.baseScoreHints!.maturityGap).toBe(c.facts.confidence);
    expect(c.baseScoreHints!.importance).toBeGreaterThanOrEqual(0.9);
  });

  it('skips notes that are done, deleted, old, private, tracked or already tasks', async () => {
    const taskTag = await db.tags.createTag('task', { showCheckbox: true });
    const boxTag = await db.tags.createTag('chore', { showCheckbox: true });
    const privateTag = await db.tags.createTag('private');
    const ideaTag = await db.tags.createTag('idea');

    const done = await db.nodes.create({ content: 'Call the dentist to schedule a cleaning' });
    await db.nodes.updateDone(done.id, true);
    const deleted = await db.nodes.create({ content: 'Pay the electricity bill' });
    await db.nodes.deleteNode(deleted.id);
    const old = await db.nodes.create({ content: 'Renew the car registration' });
    await adapter.execute('UPDATE node SET updated_at = ? WHERE id = ?', [Date.now() - 45 * DAY, old.id]);
    const tagged = await db.nodes.create({ content: 'Send the revised proposal' });
    await db.tags.applyTag(tagged.id, taskTag.id);
    const boxed = await db.nodes.create({ content: 'Wash the car' });
    await db.tags.applyTag(boxed.id, boxTag.id);
    const secretParent = await db.nodes.create({ content: 'Diary' });
    await db.tags.applyTag(secretParent.id, privateTag.id);
    await db.nodes.create({ content: 'Need to email the lawyer', parent_id: secretParent.id });
    const idea = await db.nodes.create({ content: 'Build a hex legged bot' });
    await db.tags.applyTag(idea.id, ideaTag.id);
    await db.nodes.create({ content: 'Remember to buy travel insurance' });

    expect(await titles()).toEqual(['Buy travel insurance']);
  });

  it('reads the scan window from config', async () => {
    const old = await db.nodes.create({ content: 'Renew the car registration' });
    await adapter.execute('UPDATE node SET updated_at = ? WHERE id = ?', [Date.now() - 45 * DAY, old.id]);
    expect(await titles()).toEqual([]);
    expect(await titles({ ...DEFAULT_CONFIG, actionItemWindowDays: 60 })).toEqual(['Renew the car registration']);
  });

  it('caps the list to the best candidates, deadlines and sure rules first', async () => {
    const places = 'Rome Oslo Cairo Lima Quito Hanoi Seoul Dakar Perth Turin Split Porto Malmo Basel Leeds'.split(' ');
    for (const place of places) await db.nodes.create({ content: `Want to visit ${place} someday` });
    await db.nodes.create({ content: 'TODO: renew passport tomorrow' });
    const candidates = await generateActionItemCandidates(adapter);
    expect(candidates).toHaveLength(DEFAULT_CONFIG.actionItemMaxCandidates);
    expect(candidates[0].facts.title).toBe('Renew passport tomorrow');
  });

  it('proposes the same task written in two notes only once', async () => {
    await db.nodes.create({ content: 'Need to book flights to Lisbon' });
    await db.nodes.create({ content: 'TODO: book the Lisbon flights' });
    expect(await generateActionItemCandidates(adapter)).toHaveLength(1);
  });

  it('never proposes a source again once its action item was done or saved', async () => {
    const a = await db.nodes.create({ content: 'Pay the electricity bill' });
    const b = await db.nodes.create({ content: 'Call the dentist to schedule a cleaning' });
    const c = await db.nodes.create({ content: 'Review the open pull requests' });
    const insert = (id: string, src: string, title: string, status: string, saved: string | null) =>
      adapter.execute(
        `INSERT INTO reflection (id, kind, status, title, source_node_ids, saved_node_id, created_at)
         VALUES (?, 'action_item', ?, ?, ?, ?, ?)`,
        [id, status, title, JSON.stringify([src]), saved, Date.now() - 60 * DAY]
      );
    await insert('r1', a.id, 'Pay the electricity bill', 'done', null);
    await insert('r2', b.id, 'Call the dentist to schedule a cleaning', 'expired', 'some-node');
    expect(await titles()).toEqual(['Review the open pull requests']);
    expect(c.id).toBeTruthy();
  });

  it('leaves out muted notes and muted task wordings', async () => {
    const a = await db.nodes.create({ content: 'Pay the electricity bill' });
    await db.nodes.create({ content: 'Need to call the dentist' });
    await db.nodes.create({ content: 'Review the open pull requests' });
    await adapter.execute("INSERT INTO mute (id, scope, target_id, until, created_at) VALUES ('m1', 'node', ?, NULL, 0)", [a.id]);
    await adapter.execute(
      "INSERT INTO mute (id, scope, target_id, until, created_at) VALUES ('m2', 'signature', ?, NULL, 0)",
      [actionSignature('Call the dentist')]
    );
    expect(await titles()).toEqual(['Review the open pull requests']);
  });
});

describe('action-item wording', () => {
  const candidate = (facts: Record<string, any>) => ({
    kind: 'action_item' as const,
    sourceNodeIds: ['n1'],
    category: 'work',
    durationMin: 10,
    facts,
  });

  it('uses the task itself as the title and quotes the note', () => {
    const w = generateTemplateWording(
      candidate({ title: 'Book flights to Lisbon', rule: 'obligation', excerpt: 'I need to book flights to Lisbon' })
    );
    expect(w.title).toBe('Book flights to Lisbon');
    expect(w.title).not.toMatch(/min\)/);
    expect(w.rationale).toContain('I need to book flights to Lisbon');
    expect(w.steps.length).toBeGreaterThanOrEqual(2);
  });

  it('gives questions their own steps', () => {
    const task = generateTemplateWording(candidate({ title: 'Pay the bill', rule: 'imperative', excerpt: 'Pay the bill' }));
    const question = generateTemplateWording(
      candidate({ title: 'Find an answer: How much sleep do I need?', rule: 'question', excerpt: 'How much sleep do I need?' })
    );
    expect(question.steps).not.toEqual(task.steps);
    expect(question.rationale).toContain('asked');
  });

  it('is never sent to an AI provider for rewording', async () => {
    let calls = 0;
    const provider = {
      id: 'mock' as const,
      async complete() {
        calls++;
        return '{}';
      },
    };
    const { wording } = await generateWording(candidate({ title: 'Pay the bill', rule: 'imperative' }), provider as any);
    expect(wording).toBe('template');
    expect(calls).toBe(0);
  });
});
