import { describe, it, expect } from 'vitest';
import { displayText, referencedIdsIn } from '../src/display';

const titles: Record<string, string> = {
  A: 'Deep Work',
  B: 'Ship [[node:A]] notes',
  T: 'task',
  L: 'Loop [[node:L]]',
};
const titleOf = (id: string) => titles[id];

describe('displayText', () => {
  it('shows referenced notes by name', () => {
    expect(displayText('Worked on [[node:A]] today', titleOf)).toBe('Worked on Deep Work today');
  });
  it('resolves one level of nested references and never loops', () => {
    expect(displayText('See [[node:B]]', titleOf)).toBe('See Ship Deep Work notes');
    expect(displayText('[[node:L]]', titleOf)).toBe('Loop Loop …');
  });
  it('formats dates, tags and typed title links', () => {
    const now = new Date('2026-12-20T00:00:00');
    expect(displayText('Due [[date:2026-12-18]]', titleOf)).toContain('18 Dec');
    expect(displayText('A #[[tag:T]] item', titleOf)).toBe('A #task item');
    expect(displayText('Read [[Some book]]', titleOf)).toBe('Read Some book');
    expect(now.getFullYear()).toBe(2026);
  });
  it('names missing notes plainly', () => {
    expect(displayText('Link to [[node:ZZZ]]', titleOf)).toBe('Link to a deleted note');
  });
  it('lists referenced ids', () => {
    expect(referencedIdsIn(['[[node:A]] and #[[tag:T]]', null]).sort()).toEqual(['A', 'T']);
  });
});
