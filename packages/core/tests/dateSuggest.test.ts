import { describe, it, expect } from 'vitest';
import { suggestDates } from '../src/date/suggest';

const MON = new Date(2026, 11, 21, 9); // Monday 21 Dec 2026

describe('suggestDates (the @ list)', () => {
  it('offers today, tomorrow and the coming weekdays with no typing', () => {
    const list = suggestDates('', MON);
    expect(list.slice(0, 3).map((d) => [d.label, d.iso, d.detail])).toEqual([
      ['Today', '2026-12-21', 'Mon 21 Dec'],
      ['Tomorrow', '2026-12-22', 'Tue 22 Dec'],
      ['Wednesday', '2026-12-23', 'Wed 23 Dec'],
    ]);
    expect(list.length).toBe(8);
  });

  it('narrows by what was typed', () => {
    expect(suggestDates('fr', MON).map((d) => [d.label, d.iso])).toEqual([['Friday', '2026-12-25']]);
    expect(suggestDates('to', MON).map((d) => d.label)).toEqual(['Today', 'Tomorrow']);
  });

  it('understands typed dates and puts them first', () => {
    const [first] = suggestDates('in 3 days', MON);
    expect(first).toMatchObject({ iso: '2026-12-24', word: '2026-12-24' });
    expect(suggestDates('2027-01-30', MON)[0]).toMatchObject({ iso: '2027-01-30', detail: 'Sat 30 Jan' });
    expect(suggestDates('next monday', MON)[0]).toMatchObject({ iso: '2026-12-28' });
  });

  it('offers nothing for words that are not dates', () => {
    expect(suggestDates('sam', MON)).toEqual([]);
  });
});
