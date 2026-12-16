/**
 * Desktop (Tauri) bridge. Everything that talks to the Rust shell goes through
 * here; on the web build `isDesktop()` is false and none of it runs.
 */

import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

export { invoke };

export function isDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/** Opens a folder picker and writes a database copy there. Resolves to the file path, or null if cancelled. */
export function backupDatabase(): Promise<string | null> {
  return invoke<string | null>('db_backup');
}

export interface DesktopHandlers {
  onQuickCapture: (text: string) => void;
  onOpenNode: (nodeId: string) => void;
}

/** Subscribes to shell events and delivers any deep link the app was launched with. Returns an unsubscribe function. */
export async function connectDesktop(handlers: DesktopHandlers): Promise<() => void> {
  const unlistenCapture = await listen<string>('quick-capture', (e) => handlers.onQuickCapture(e.payload));
  const unlistenOpen = await listen<string>('open-node', (e) => handlers.onOpenNode(e.payload));
  const pending = await invoke<string | null>('take_pending_node');
  if (pending) handlers.onOpenNode(pending);
  return () => {
    unlistenCapture();
    unlistenOpen();
  };
}
