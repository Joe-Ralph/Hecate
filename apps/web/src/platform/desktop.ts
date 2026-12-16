/**
 * Desktop (Tauri) bridge. Everything that talks to the Rust shell goes through
 * here; on the web build `isDesktop()` is false and none of it runs.
 */

import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { AiCompletionRequest, AiProvider } from '@hecate/ai';
import type { SettingsMap } from '@hecate/core';

export { invoke };

const AI_KEY_NAME = 'ai-api-key';

export function isDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

type RemoteProviderId = Exclude<AiProvider['id'], 'mock'>;

/** Runs completions in Rust, which reads the API key from the OS keychain. */
export class DesktopAiProvider implements AiProvider {
  constructor(
    public id: RemoteProviderId,
    private getSettings: () => Promise<SettingsMap>
  ) {}

  async complete(req: AiCompletionRequest): Promise<string> {
    const settings = await this.getSettings();
    return invoke<string>('ai_complete', {
      req: {
        provider: this.id,
        model: settings.aiModel ?? null,
        endpoint: settings.aiEndpoint ?? null,
        system: req.system,
        user: req.user,
        maxTokens: req.maxTokens,
        json: req.json ?? false,
      },
    });
  }
}

export const aiKey = {
  save: (secret: string) => invoke<void>('store_secret', { key: AI_KEY_NAME, secret }),
  exists: () => invoke<boolean>('has_secret', { key: AI_KEY_NAME }),
  remove: () => invoke<void>('delete_secret', { key: AI_KEY_NAME }),
};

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
