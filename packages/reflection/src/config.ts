/**
 * Reflection Engine Configuration & Defaults (Section 14)
 */

export interface EngineConfig {
  slots: number;
  reserve: number;
  trackedTags: string[];
  seedMinAgeDays: number;
  stalledDays: number;
  unrevisitedDaysCreated: number;
  unrevisitedDaysNotOpened: number;
  maxDurationMin: number;
  mmrLambda: number;
  decayPerDay: number;
  refreshPerDay: number;
  evergreenCooldownDays: number;
  skipMuteNodeDays: number;
  embeddingSimilarityThreshold: number;
  llmConcurrency: number;
  aiEnabled: boolean;
  /** Notes edited within this many days are scanned for things to do. */
  actionItemWindowDays: number;
  /** At most this many action-item candidates are proposed per run. */
  actionItemMaxCandidates: number;
  /** Turn a visible action item into a real task node without asking. */
  autoCreateTasks: boolean;
  /** At most this many task nodes are created automatically per local day. */
  autoCreateTasksPerDay: number;
  /**
   * Action items detected with less confidence than this (questions, hints)
   * are shown as cards but not turned into task nodes automatically.
   */
  autoCreateMinConfidence: number;
  /** Dislikes after which an item is muted for good. Action items need only one. */
  dislikeBanThreshold: number;
}

export const DEFAULT_CONFIG: EngineConfig = {
  slots: 4,
  reserve: 4,
  trackedTags: ['#idea', '#goal', '#project'],
  seedMinAgeDays: 2,
  stalledDays: 14,
  unrevisitedDaysCreated: 14,
  unrevisitedDaysNotOpened: 21,
  maxDurationMin: 30,
  mmrLambda: 0.4,
  decayPerDay: 0.98,
  refreshPerDay: 5,
  evergreenCooldownDays: 2,
  skipMuteNodeDays: 30,
  embeddingSimilarityThreshold: 0.82,
  llmConcurrency: 2,
  aiEnabled: false,
  actionItemWindowDays: 30,
  actionItemMaxCandidates: 12,
  autoCreateTasks: true,
  autoCreateTasksPerDay: 3,
  autoCreateMinConfidence: 0.5,
  dislikeBanThreshold: 2,
};
