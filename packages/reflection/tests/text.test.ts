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

  it('keeps the verb of a follow-up marker', () => {
    expect(detectAction('Follow-up: landlord about the deposit')?.title).toBe('Follow up: landlord about the deposit');
    expect(detectAction('Reminder: water the ferns')?.title).toBe('Water the ferns');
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

  it('treats a short, title-like opener as a suggestion only', () => {
    // Could be titles: detected, but under the 0.5 bar for creating a task automatically
    expect(detectAction('Design book 42')?.confidence).toBeLessThan(0.5);
    expect(detectAction('Order history')?.confidence).toBeLessThan(0.5);
    // Already rejected outright by the noun-follower rule
    expect(detectAction('Call log')).toBeNull();
    expect(detectAction('Review meeting')?.confidence).toBeLessThan(0.5);
    // Clearly instructions: a determiner, enough words, or a deadline settles it
    expect(detectAction('Design the landing page')?.confidence).toBeGreaterThanOrEqual(0.5);
    expect(detectAction('Call Maya tomorrow')?.confidence).toBeGreaterThanOrEqual(0.5);
    expect(detectAction('Review the open pull requests before standup')?.confidence).toBeGreaterThanOrEqual(0.5);
    // Verbs that are rarely nouns are unaffected
    expect(detectAction('Pay rent')?.confidence).toBeGreaterThanOrEqual(0.5);
  });

  it('notices deadlines', () => {
    expect(detectAction('Remember to buy travel insurance by Friday')?.hasDeadline).toBe(true);
    expect(detectAction('Pay the electricity bill')?.hasDeadline).toBe(false);
  });

  it('gives the same signature to the same task worded twice', () => {
    expect(actionSignature('Book flights to Lisbon')).toBe(actionSignature('book the Lisbon flights'));
  });
});

describe('action detection: statements that only look like tasks', () => {
  it('ignores an obligation inside a describing clause', () => {
    expect(detectAction('Stoicism treats patience as a virtue that should be practised daily')).toBeNull();
    expect(detectAction('Compound interest is a force which must be respected')).toBeNull();
    // …but not when the note itself is an instruction
    expect(detectAction('Email the list of bugs that need to be fixed')?.rule).toBe('imperative');
  });

  it('ignores general passive remarks but keeps passive tasks about a particular thing', () => {
    expect(detectAction('Habits must be built slowly')).toBeNull();
    expect(detectAction('Bread dough should be kneaded for ten minutes')).toBeNull();
    expect(detectAction('The passport must be renewed before the trip')?.title).toBe(
      'The passport must be renewed before the trip'
    );
    expect(detectAction('My bike needs to be serviced')).not.toBeNull();
    expect(detectAction('Forms must be submitted by Friday')?.hasDeadline).toBe(true);
    // Not passive: the writer has to be somewhere
    expect(detectAction('I need to be at the airport by 6')?.title).toBe('Be at the airport by 6');
  });

  it('ignores views someone else is reported to hold, unless they are about me', () => {
    expect(detectAction('Kahneman says we should distrust quick intuitions')).toBeNull();
    expect(detectAction('The author argues that leaders need to listen more')).toBeNull();
    expect(detectAction('The doctor said I should drink more water')?.title).toBe('Drink more water');
  });

  it('ignores reports that something was done', () => {
    expect(detectAction('Clean the gutters was finished last weekend')).toBeNull();
    expect(detectAction('Order the cake is already sorted')).toBeNull();
    expect(detectAction('Pay rent - done')).toBeNull();
    // A completion verb inside a clause does not make the instruction a report
    expect(detectAction('Check whether the invoice was completed')?.rule).toBe('imperative');
    expect(detectAction('Ask Sam if the migration is done')?.rule).toBe('imperative');
  });
});

describe('action detection: things left hanging', () => {
  it('notices supplies running down, lapsed dates and unanswered requests', () => {
    for (const text of [
      'We are almost out of printer paper',
      'My driving licence is expired',
      'The contractor hasn’t sent the quote yet',
      'No one has responded to the survey invite',
      'Still waiting on the insurance payout',
    ]) {
      const item = detectAction(text);
      expect(item, text).toMatchObject({ rule: 'unresolved', title: `Sort out: ${text}` });
      // Unsure by design: shown as a card, never auto-created as a task
      expect(item!.confidence).toBeLessThan(0.5);
    }
  });

  it('does not read ordinary statements as unresolved', () => {
    expect(detectAction('I still don’t like cilantro')).toBeNull();
    expect(detectAction('The parcel has not been a problem')).toBeNull();
    expect(detectAction('The membership was renewed in March')).toBeNull();
    expect(detectAction('Ran out the door at 7 and made the train')).toBeNull();
  });

  it('gives the hint the same signature as the note it came from', () => {
    expect(actionSignature('Sort out: My driving licence is expired')).toBe(actionSignature('my driving licence is expired'));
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
