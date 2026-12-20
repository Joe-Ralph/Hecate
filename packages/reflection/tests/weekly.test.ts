import { describe, it, expect, beforeEach } from 'vitest';
import { MemoryStorageAdapter, HecateDatabase } from '@hecate/storage';
import { buildWeeklyReview, isoWeek, mondayOf, weekLine } from '../src/weekly/review';

const DAY = 24 * 60 * 60 * 1000;
// Monday 14 Dec 2026 to Sunday 20 Dec 2026, local time
const MON = new Date(2026, 11, 14).getTime();
const at = (dayOffset: number, hour = 10) => new Date(2026, 11, 14 + dayOffset, hour).getTime();

describe('weekly review (notes and tasks only)', () => {
  let adapter: MemoryStorageAdapter;
  let db: HecateDatabase;
  let taskTagId: string;

  beforeEach(async () => {
    adapter = new MemoryStorageAdapter();
    await adapter.init();
    db = await HecateDatabase.create(adapter);
    taskTagId = (await db.tags.getTagByName('task'))!.id;
  });

  const note = async (content: string, day: number, opts: { task?: boolean; doneDay?: number; tag?: string } = {}) => {
    const n = await db.nodes.create({ content });
    if (opts.task) await db.tags.applyTag(n.id, taskTagId);
    if (opts.tag) {
      const t = (await db.tags.getTagByName(opts.tag)) || (await db.tags.createTag(opts.tag));
      await db.tags.applyTag(n.id, t.id);
    }
    const done = opts.doneDay != null ? at(opts.doneDay, 17) : null;
    await adapter.execute('UPDATE node SET created_at = ?, updated_at = ?, done_at = ? WHERE id = ?', [
      at(day),
      done ?? at(day),
      done,
      n.id,
    ]);
    return n;
  };

  it('works out week number and Monday', () => {
    expect(isoWeek(MON)).toEqual({ week: 51, year: 2026 });
    expect(mondayOf(at(6, 23))).toBe(MON);
    expect(isoWeek(new Date(2027, 0, 1).getTime())).toEqual({ week: 53, year: 2026 });
  });

  it('counts the week, fills each day and writes the line from the numbers', async () => {
    await note('Send the revised proposal', 0, { task: true, doneDay: 3 });
    await note('Book the venue', 1, { task: true, doneDay: 1 });
    await note('Fix the login bug', 2, { task: true, doneDay: 4 });
    await note('Plan the offsite agenda', 2, { task: true });
    await note('Idea: a reading log page', 5);
    await note('Last week note', -3);

    const r = await buildWeeklyReview(adapter, MON, at(6, 20));
    expect(r.week).toBe(51);
    expect(r.days.map((d) => d.iso)).toEqual([
      '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20',
    ]);
    expect(r.metrics).toMatchObject({ written: 5, finished: 3, stillOpen: 1 });
    expect(r.line).toBe('A strong week for getting things done: you finished 3 of 4 tasks.');
    // Thursday: the proposal was finished that day
    expect(r.days[3].finished).toBe(1);
    expect(r.days[3].items[0].content).toBe('Send the revised proposal');
    expect(r.days[6].written + r.days[6].finished).toBe(0);
    // Written Wednesday, finished Friday: each day says what happened on it
    const bug = r.sections.flatMap((s) => s.items).find((i) => i.content === 'Fix the login bug')!;
    expect(bug).toMatchObject({ writtenIso: '2026-12-16', doneIso: '2026-12-18' });
    expect(r.days[4].items.map((i) => i.content)).toContain('Fix the login bug');
    // Nothing from the week before
    expect(JSON.stringify(r)).not.toContain('Last week note');
    expect(r.carry.map((c) => c.content)).toContain('Plan the offsite agenda');
  });

  it('flags a task left open and a to-do that is not a task yet, each with its day', async () => {
    await note('Write up the proposal lessons', 0, { task: true });
    await note('Need to call the landlord about the boiler', 2);
    const r = await buildWeeklyReview(adapter, MON, at(6, 20));
    const leftOpen = r.patterns.find((p) => p.kind === 'left_open');
    expect(leftOpen).toMatchObject({ content: 'Write up the proposal lessons', sinceIso: '2026-12-14' });
    const notTask = r.patterns.find((p) => p.kind === 'not_a_task');
    expect(notTask).toMatchObject({ dayIso: '2026-12-16' });
  });

  it('reports something that keeps coming up only when it shows on three different days', async () => {
    await note('Deep Work chapter 2 notes', 1, { tag: 'book' });
    await note('Deep Work chapter 3 notes', 2, { tag: 'book' });
    let r = await buildWeeklyReview(adapter, MON, at(6, 20));
    expect(r.patterns.some((p) => p.kind === 'keeps_coming_up')).toBe(false);

    await note('Deep Work chapter 4 notes', 5, { tag: 'book' });
    r = await buildWeeklyReview(adapter, MON, at(6, 20));
    const p = r.patterns.find((x) => x.kind === 'keeps_coming_up');
    expect(p).toMatchObject({ days: ['2026-12-15', '2026-12-16', '2026-12-19'] });
    expect(r.sections[0]).toMatchObject({ title: 'book', tag: 'book' });
    expect(r.metrics.mainTag).toBe('book');
  });

  it('leaves the saved review note and its children out of the review', async () => {
    await note('Ship the release notes', 1, { task: true, doneDay: 2 });
    const before = await buildWeeklyReview(adapter, MON, at(6, 20));
    const saved = await note('Week 51 review (14 to 20 Dec)', 6);
    await adapter.execute('UPDATE node SET meta = ? WHERE id = ?', [JSON.stringify({ weeklyReview: '2026-12-14' }), saved.id]);
    const line = await db.nodes.create({ parent_id: saved.id, content: before.line });
    const list = await db.nodes.create({ parent_id: saved.id, content: 'Carry into next week' });
    await db.nodes.create({ parent_id: list.id, content: 'Carry this' });
    for (const id of [line.id, list.id]) {
      await adapter.execute('UPDATE node SET created_at = ? WHERE id = ?', [at(6), id]);
    }
    const after = await buildWeeklyReview(adapter, MON, at(6, 20));
    expect(after.metrics).toEqual(before.metrics);
    expect(JSON.stringify(after)).not.toContain('Week 51 review');
  });

  it('keeps notes tagged #private out', async () => {
    await note('Private thing', 1, { tag: 'private' });
    const r = await buildWeeklyReview(adapter, MON, at(6, 20));
    expect(JSON.stringify(r)).not.toContain('Private thing');
  });

  it('words a quiet week and a notes-only week plainly', () => {
    const base = { written: 0, finished: 0, stillOpen: 0, activeDays: 0, mainTag: null };
    expect(weekLine(base)).toBe('A quiet week: nothing was written or finished.');
    expect(weekLine({ ...base, written: 4, activeDays: 2, mainTag: 'idea' })).toBe(
      'A week for notes: you wrote 4 notes on 2 days, mostly on #idea.'
    );
    expect(weekLine({ ...base, written: 6, finished: 1, stillOpen: 5, activeDays: 4 })).toBe(
      'A week with more started than finished: you finished 1 of 6 tasks.'
    );
  });
});
