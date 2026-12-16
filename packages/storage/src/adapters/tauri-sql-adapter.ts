/**
 * Tauri SQLite Storage Adapter
 * Sends SQL to the desktop shell's `db_execute` / `db_query` Rust commands,
 * which run it on a single native SQLite connection (so a transaction's
 * BEGIN, statements and COMMIT all reach the same connection).
 */

import { StorageAdapter } from './storage-adapter';

/** Shape of `invoke` from `@tauri-apps/api/core`, injected to keep this package platform-free. */
export type TauriInvoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

/** JSON has no `undefined`; SQLite binds it as NULL like the wasm adapter does. */
function toParams(params: any[]): unknown[] {
  return params.map((p) => (p === undefined ? null : p));
}

export class TauriSqlAdapter implements StorageAdapter {
  constructor(private invoke: TauriInvoke) {}

  async execute(sql: string, params: any[] = []): Promise<void> {
    await this.invoke<void>('db_execute', { sql, params: toParams(params) });
  }

  async query<T = any>(sql: string, params: any[] = []): Promise<T[]> {
    return this.invoke<T[]>('db_query', { sql, params: toParams(params) });
  }

  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    await this.execute('BEGIN TRANSACTION');
    try {
      const res = await fn();
      await this.execute('COMMIT');
      return res;
    } catch (err) {
      await this.execute('ROLLBACK');
      throw err;
    }
  }

  async close(): Promise<void> {
    // The connection is owned by the desktop shell and lives for the app's lifetime.
  }
}
