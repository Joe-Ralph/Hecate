/**
 * Switches the optional on-device model on and off for the reflection
 * engine, and keeps note vectors up to date in small background steps.
 */

import type { SettingsMap } from '@hecate/core';
import { DefaultReflectionEngine, ReflectionEngine } from '@hecate/reflection';
import { isDesktop } from '../platform/desktop';
import { LocalModelEmbedder } from './localEmbedder';

export type LocalModelState = 'off' | 'loading' | 'ready' | 'failed';

export interface LocalModelStatus {
  state: LocalModelState;
  /** Notes still waiting to be read by the model. */
  pending: number;
  error?: string;
}

let status: LocalModelStatus = { state: 'off', pending: 0 };
let current: { embedder: LocalModelEmbedder; engine: DefaultReflectionEngine; timer: ReturnType<typeof setTimeout> | null } | null = null;
const listeners = new Set<(s: LocalModelStatus) => void>();

function setStatus(next: LocalModelStatus) {
  status = next;
  for (const l of listeners) l(status);
}

export function getLocalModelStatus(): LocalModelStatus {
  return status;
}

export function onLocalModelStatus(cb: (s: LocalModelStatus) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/**
 * Where model files come from. The desktop app may not reach the internet
 * (its content security policy only allows its own files), so it reads the
 * copy bundled under /models/ by `pnpm --filter @hecate/web fetch-model`.
 * The web app downloads once from Hugging Face and keeps it in the browser cache.
 */
export function localModelSource(settings: SettingsMap): string | null {
  if (settings.coachLocalModelUrl) return settings.coachLocalModelUrl;
  return isDesktop() ? '/models/' : null;
}

const STEP_NOTES = 64;
const STEP_PAUSE_MS = 400;
const IDLE_RECHECK_MS = 60_000;

/** Applies the `coachLocalModel` setting. Safe to call repeatedly. */
export function applyLocalModelSetting(engine: ReflectionEngine | null, settings: SettingsMap): void {
  if (current) {
    if (current.timer) clearTimeout(current.timer);
    current.engine.setEmbedder(null);
    current.embedder.dispose();
    current = null;
  }
  if (!settings.coachLocalModel || !(engine instanceof DefaultReflectionEngine) || typeof Worker === 'undefined') {
    setStatus({ state: 'off', pending: 0 });
    return;
  }

  const embedder = new LocalModelEmbedder(localModelSource(settings));
  const session = { embedder, engine, timer: null as ReturnType<typeof setTimeout> | null };
  current = session;
  engine.setEmbedder(embedder);
  setStatus({ state: 'loading', pending: 0 });

  // Embed a few notes at a time, pausing between steps; then look again now and then for edits
  const step = async () => {
    if (current !== session) return;
    const result = await engine.syncEmbeddings({ maxNotes: STEP_NOTES, budgetMs: 5000 });
    if (current !== session) return;
    if (result === null) {
      const error = engine.getSemanticIndex()?.lastError;
      if (error) {
        console.warn('On-device model unavailable; the coach continues without it:', error);
        setStatus({ state: 'failed', pending: 0, error: error instanceof Error ? error.message : String(error) });
      }
      session.timer = setTimeout(step, IDLE_RECHECK_MS);
      return;
    }
    setStatus({ state: 'ready', pending: result.pending });
    session.timer = setTimeout(step, result.pending > 0 ? STEP_PAUSE_MS : IDLE_RECHECK_MS);
  };
  session.timer = setTimeout(step, 1500);
}
