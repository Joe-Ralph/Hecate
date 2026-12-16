/**
 * Tasks that are only hinted at ("The parcel has not arrived yet"): no
 * rule keyword, but a careful reader sees something needs doing.
 *
 * Method: compare a note's vector with two small sets of example
 * sentences, one of situations that call for action and one of plain
 * statements. The examples below were written for this purpose and are
 * deliberately not taken from the evaluation notes.
 */

import { detectAction, ActionItem, ActionRule } from '../text/actions';
import { plainText } from '../text/tokens';
import { Embedder } from './embedder';
import { topKMeanSimilarity } from './math';

export const NEEDS_ACTION_EXAMPLES = [
  'The car insurance expires at the end of the month',
  'We are almost out of printer ink',
  'The invoice from the designer is still unpaid',
  'I never heard back from the accountant',
  'The smoke alarm keeps beeping',
  'The front door lock is getting stuck',
  'My laptop charger has stopped working',
  'Sarah is still waiting for my answer about the wedding',
  'The parcel has not arrived yet',
  'The warranty claim form is still sitting on my desk',
  'Rent is due on the first',
  'The bike has a flat tyre',
  'There is no milk left in the fridge',
  'The tax return has not been filed yet',
  'The subscription renews next week and I have not cancelled it',
  'The heating is making a strange noise again',
];

export const STATEMENT_EXAMPLES = [
  'The museum was quiet on Tuesday morning',
  'The author argues that habits shape identity',
  'We had a lovely dinner at the Italian place',
  'The meeting went well and everyone agreed on the timeline',
  'I finished the painting last night',
  'The new laptop is fast and light',
  'Coffee tastes better when it is freshly ground',
  'The quarterly numbers were higher than expected',
  'My sister moved to Toronto last year',
  'The hike took four hours and the view was worth it',
  'The chapter explains how memory consolidates during sleep',
  'I felt tired but happy after the workout',
  'The car passed its inspection without any issues',
  'The invoice was paid on Monday',
  'The parcel arrived this morning',
  'Notes from the lecture on Roman history',
];

/**
 * Margin (similarity to needs-action examples minus similarity to
 * statements) at or above which a note is treated as a hinted task.
 * Chosen on a separate development set, not on the shared evaluation set
 * (tests/fixtures/hintDevSet.ts); specific to all-MiniLM-L6-v2.
 */
export const HINT_MARGIN = 0.05;

/** Things the rules deliberately reject must not come back in as hints. */
const NOT_A_HINT =
  /\b(?:should|could|would|might|must)(?:n['’]?t)? have\b|^\[(?:x|X)\]|\b(?:was|were|been) (?:done|finished|completed|fixed|paid|sorted)\b/;

export type TaskRule = ActionRule | 'hinted';

export interface DetectedTask extends Omit<ActionItem, 'rule'> {
  rule: TaskRule;
}

export class HintedTaskDetector {
  private constructor(
    private needsAction: Float32Array[],
    private statements: Float32Array[],
    public margin: number
  ) {}

  /** Embeds the example sentences once (32 short sentences). */
  static async create(embedder: Embedder, margin = HINT_MARGIN): Promise<HintedTaskDetector> {
    const all = await embedder.embed([...NEEDS_ACTION_EXAMPLES, ...STATEMENT_EXAMPLES]);
    return new HintedTaskDetector(
      all.slice(0, NEEDS_ACTION_EXAMPLES.length),
      all.slice(NEEDS_ACTION_EXAMPLES.length),
      margin
    );
  }

  /** Positive when the note reads more like a situation needing action than a statement. */
  score(vec: Float32Array): number {
    return topKMeanSimilarity(vec, this.needsAction, 3) - topKMeanSimilarity(vec, this.statements, 3);
  }

  /**
   * The rules first, so explicit tasks keep their rewritten titles and
   * precision; the model is consulted only for what the rules pass over.
   * A hinted task keeps the note's own words as its title, since nothing
   * here can write.
   */
  detect(content: string, vec: Float32Array): DetectedTask | null {
    const explicit = detectAction(content);
    if (explicit) return explicit;
    const text = plainText(content);
    if (text.length < 12 || text.length > 240 || NOT_A_HINT.test(text)) return null;
    const score = this.score(vec);
    if (score < this.margin) return null;
    const title = text.replace(/[\s.,;:]+$/, '');
    return {
      title: title.length > 90 ? `${title.slice(0, 89).trimEnd()}…` : title,
      rule: 'hinted',
      // Hints are guesses: never rank above a weak explicit rule
      confidence: Math.min(0.45, 0.3 + score),
      hasDeadline: false,
    };
  }
}
