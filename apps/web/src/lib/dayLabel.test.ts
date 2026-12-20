import { describe, it, expect } from 'vitest';
import { dayLabel, nodeLabel } from './dayLabel';

describe('dayLabel', () => {
  it('formats an ISO day', () => {
    expect(dayLabel('2026-12-20')).toBe('Sun 20 Dec');
  });
  it('leaves other text alone', () => {
    expect(dayLabel('Buy milk')).toBe('Buy milk');
  });
  it('only changes day notes', () => {
    expect(nodeLabel({ kind: 'day', content: '2026-12-20' }, '2026-12-20')).toBe('Sun 20 Dec');
    expect(nodeLabel({ kind: 'content', content: '2026-12-20' }, '2026-12-20')).toBe('2026-12-20');
  });
});
