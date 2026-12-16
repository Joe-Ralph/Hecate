import { EVAL_NOTES, RELATED_PAIRS, EvalNote } from './evalNotes';

export interface TaskScore {
  precision: number;
  recall: number;
  /** Recall on explicit tasks only (a rule keyword or imperative is present). */
  explicitRecall: number;
  /** Recall on tasks that are only hinted at. */
  implicitRecall: number;
  /** Share of detected true tasks whose title contains all expected words. */
  titleAccuracy: number;
  falsePositives: string[];
  missed: string[];
}

/** Scores a task detector: return the task title for a note, or null when it is not a task. */
export function scoreTaskDetection(detect: (note: EvalNote) => string | null): TaskScore {
  let truePositives = 0;
  let predicted = 0;
  let titled = 0;
  let titleChecked = 0;
  const falsePositives: string[] = [];
  const missed: string[] = [];
  const recallOf = (subset: EvalNote[], hits: Set<string>) =>
    subset.length === 0 ? 1 : subset.filter((n) => hits.has(n.id)).length / subset.length;
  const hits = new Set<string>();

  for (const note of EVAL_NOTES) {
    const title = detect(note);
    if (title !== null) {
      predicted++;
      if (note.isTask) {
        truePositives++;
        hits.add(note.id);
        if (note.taskWords) {
          titleChecked++;
          const lower = title.toLowerCase();
          if (note.taskWords.every((w) => lower.includes(w))) titled++;
        }
      } else {
        falsePositives.push(note.id);
      }
    } else if (note.isTask) {
      missed.push(note.id);
    }
  }

  const tasks = EVAL_NOTES.filter((n) => n.isTask);
  return {
    precision: predicted === 0 ? 1 : truePositives / predicted,
    recall: recallOf(tasks, hits),
    explicitRecall: recallOf(tasks.filter((n) => !n.implicit), hits),
    implicitRecall: recallOf(tasks.filter((n) => n.implicit), hits),
    titleAccuracy: titleChecked === 0 ? 1 : titled / titleChecked,
    falsePositives,
    missed,
  };
}

/** Share of RELATED_PAIRS the method links, and how many unrelated cross-theme pairs it wrongly links. */
export function scoreRelatedness(related: (a: EvalNote, b: EvalNote) => boolean): {
  pairRecall: number;
  crossThemeFalseLinks: number;
} {
  const byId = new Map(EVAL_NOTES.map((n) => [n.id, n]));
  const found = RELATED_PAIRS.filter(([a, b]) => related(byId.get(a)!, byId.get(b)!)).length;
  let falseLinks = 0;
  for (let i = 0; i < EVAL_NOTES.length; i++) {
    for (let j = i + 1; j < EVAL_NOTES.length; j++) {
      if (EVAL_NOTES[i].theme !== EVAL_NOTES[j].theme && related(EVAL_NOTES[i], EVAL_NOTES[j])) falseLinks++;
    }
  }
  return { pairRecall: found / RELATED_PAIRS.length, crossThemeFalseLinks: falseLinks };
}

/**
 * Purity of a grouping of notes into themes: for each group, the share of
 * its notes that belong to its most common true theme, weighted by size.
 * 1.0 means every group holds a single theme. Ungrouped notes count as misses.
 */
export function scoreThemePurity(groupOf: (note: EvalNote) => string | null): { purity: number; groups: number } {
  const groups = new Map<string, EvalNote[]>();
  for (const note of EVAL_NOTES) {
    const g = groupOf(note);
    if (g === null) continue;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g)!.push(note);
  }
  let majority = 0;
  for (const members of groups.values()) {
    const counts = new Map<string, number>();
    for (const n of members) counts.set(n.theme, (counts.get(n.theme) || 0) + 1);
    majority += Math.max(...counts.values());
  }
  return { purity: majority / EVAL_NOTES.length, groups: groups.size };
}
