import { describe, it, expect } from 'vitest';
import { plainText, tokenize, stem } from '../src/text/tokens';
import { buildCorpus, keyPhrases } from '../src/text/keyphrases';
import { textRank, topRanked } from '../src/text/textrank';
import { detectAction, actionSignature } from '../src/text/actions';
import { EVAL_NOTES } from './fixtures/evalNotes';
import { scoreTaskDetection, scoreRelatedness } from './fixtures/evalHarness';

describe('text preparation', () => {
  it('strips Hecate inline markup', () => {
    expect(plainText('Call **Maya** [[node:01ABC]] about #[[tag:01T]] the [trip](https://x.y) [[date:2026-11-10]]')).toBe(
      'Call Maya about the trip'
    );
  });

  it('stems related word forms to the same term', () => {
    expect(stem('plans')).toBe(stem('plan'));
    expect(stem('planning')).toBe(stem('plan'));
    expect(stem('flights')).toBe(stem('flight'));
    expect(tokenize('I need to book the flights')).toEqual(['book', 'flight']);
  });
});

describe('key phrases', () => {
  it('prefers terms that recur in the set but are rare in the corpus', () => {
    const all = EVAL_NOTES.map((n) => n.text);
    const corpus = buildCorpus(all);
    const reading = EVAL_NOTES.filter((n) => n.theme === 'reading').map((n) => n.text);
    const phrases = keyPhrases(reading, corpus, 4).map((p) => p.phrase);
    expect(phrases.some((p) => p.includes('deep work') || p.includes('work'))).toBe(true);
    expect(phrases).not.toContain('the');
  });
});

describe('TextRank', () => {
  it('ranks a text that shares vocabulary with many others above an outlier', () => {
    const texts = [
      'Deep work requires long stretches of focus',
      'Focus is trained through deep work sessions',
      'Long focus sessions make deep work possible',
      'The cat sat on the warm windowsill',
    ];
    const rank = textRank(texts);
    expect(rank[3]).toBeLessThan(Math.min(rank[0], rank[1], rank[2]));
    expect(topRanked(texts, 2)).not.toContain(3);
  });

  it('handles empty and single inputs', () => {
    expect(textRank([])).toEqual([]);
    expect(textRank(['only one note here'])).toHaveLength(1);
  });
});

describe('action detection', () => {
  it('rewrites an obligation into an instruction', () => {
    expect(detectAction('I need to book flights to Lisbon before prices go up')?.title).toBe(
      'Book flights to Lisbon before prices go up'
    );
    expect(detectAction('TODO: renew passport, it expires in June')).toMatchObject({ rule: 'marker', title: 'Renew passport, it expires in June' });
  });

  it('keeps the sentence when someone else has to act', () => {
    const item = detectAction('Priya needs to approve the budget before we can hire');
    expect(item?.title).toBe('Priya needs to approve the budget before we can hire');
  });

  it('ignores regrets, reports and noun-like openers', () => {
    expect(detectAction('I should have stretched before the run')).toBeNull();
    expect(detectAction('Book notes on the Lisbon travel guide')).toBeNull();
    expect(detectAction('Plan for Q3 looks solid after the offsite')).toBeNull();
    expect(detectAction('Ran 5k in 29 minutes')).toBeNull();
  });

  it('notices deadlines', () => {
    expect(detectAction('Remember to buy travel insurance by Friday')?.hasDeadline).toBe(true);
    expect(detectAction('Pay the electricity bill')?.hasDeadline).toBe(false);
  });

  it('gives the same signature to the same task worded twice', () => {
    expect(actionSignature('Book flights to Lisbon')).toBe(actionSignature('book the Lisbon flights'));
  });
});

describe('baseline on the shared evaluation set', () => {
  it('rule-based task detection: report and minimum bar', () => {
    const score = scoreTaskDetection((note) => detectAction(note.text)?.title ?? null);
    console.log(
      `STATIC task detection: precision ${score.precision.toFixed(2)}, recall ${score.recall.toFixed(2)} ` +
        `(explicit ${score.explicitRecall.toFixed(2)}, implicit ${score.implicitRecall.toFixed(2)}), ` +
        `title accuracy ${score.titleAccuracy.toFixed(2)}; false positives [${score.falsePositives}], missed [${score.missed}]`
    );
    expect(score.precision).toBeGreaterThanOrEqual(0.85);
    expect(score.explicitRecall).toBeGreaterThanOrEqual(0.85);
  });

  it('word-overlap relatedness: report only', () => {
    const jaccard = (a: string, b: string) => {
      const x = new Set(tokenize(a));
      const y = new Set(tokenize(b));
      let inter = 0;
      for (const t of x) if (y.has(t)) inter++;
      return inter / Math.max(1, x.size + y.size - inter);
    };
    const score = scoreRelatedness((a, b) => jaccard(a.text, b.text) >= 0.2);
    console.log(`STATIC word-overlap relatedness: pair recall ${score.pairRecall.toFixed(2)}, cross-theme false links ${score.crossThemeFalseLinks}`);
    expect(score.pairRecall).toBeGreaterThanOrEqual(0);
  });
});
