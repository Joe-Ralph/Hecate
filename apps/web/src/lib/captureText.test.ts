import { describe, it, expect } from 'vitest';
import { resolveCaptureText } from './captureText';

const now = new Date(2026, 11, 20); // Sunday 20 Dec 2026
const links = (existing: Record<string, string> = {}) => {
  const created: string[] = [];
  return {
    created,
    findByTitle: async (t: string) => existing[t.toLowerCase()] ?? null,
    create: async (t: string) => {
      created.push(t);
      return `new-${created.length}`;
    },
  };
};

describe('resolveCaptureText', () => {
  it('turns @ words into dates', async () => {
    expect(await resolveCaptureText('Dentist @tomorrow', links(), now)).toBe('Dentist [[date:2026-12-21]]');
    expect(await resolveCaptureText('Call @friday, then rest', links(), now)).toBe('Call [[date:2026-12-25]], then rest');
    expect(await resolveCaptureText('Review @next monday', links(), now)).toBe('Review [[date:2026-12-28]]');
    expect(await resolveCaptureText('Ship @2027-01-30', links(), now)).toBe('Ship [[date:2027-01-30]]');
  });

  it('leaves email addresses and unknown @ words alone', async () => {
    expect(await resolveCaptureText('Mail sam@today.com', links(), now)).toBe('Mail sam@today.com');
    expect(await resolveCaptureText('Ping @sam', links(), now)).toBe('Ping @sam');
  });

  it('links to a note with that title', async () => {
    const l = links({ 'plan the trip': 'abc' });
    expect(await resolveCaptureText('Ask Sam about [[Plan the trip]]', l, now)).toBe('Ask Sam about [[node:abc]]');
    expect(l.created).toEqual([]);
  });

  it('closes a link left open at the end, and makes the note when it is new', async () => {
    const l = links();
    expect(await resolveCaptureText('Ask Sam about [[Packing list', l, now)).toBe('Ask Sam about [[node:new-1]]');
    expect(l.created).toEqual(['Packing list']);
  });

  it('keeps stored markup as it is', async () => {
    const text = 'See [[node:xyz]] on [[date:2026-12-21]]';
    expect(await resolveCaptureText(text, links(), now)).toBe(text);
  });
});
