/**
 * Saved graph layout: node positions and pinned nodes.
 * Kept in memory for the session and written to the settings table, so the
 * graph looks the same after navigating away, editing, or restarting the app.
 */

import { StorageAdapter } from '@hecate/storage';
import { GraphData } from './layout';
import { Point } from './physics';

export interface SavedLayout {
  /** structureHash() of the graph these positions were settled for. */
  hash: string;
  positions: Map<string, Point>;
  pinned: Set<string>;
}

const SETTINGS_KEY = 'graph_layout';
const FORMAT_VERSION = 1;

const cache = new WeakMap<StorageAdapter, SavedLayout>();

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Fingerprint of which nodes and links exist, independent of their order.
 * Two graphs with the same hash can share a settled layout as-is.
 */
export function structureHash(data: GraphData): string {
  let nodeSum = 0;
  for (const n of data.nodes) nodeSum = (nodeSum + hashString(n.id)) >>> 0;
  let linkSum = 0;
  for (const l of data.links) {
    linkSum = (linkSum + hashString(`${l.source}>${l.target}:${l.kind}`)) >>> 0;
  }
  return `${data.nodes.length}.${nodeSum.toString(36)}.${data.links.length}.${linkSum.toString(36)}`;
}

/** The layout remembered this session, else the one stored in the database, else null. */
export async function recallLayout(adapter: StorageAdapter): Promise<SavedLayout | null> {
  const remembered = cache.get(adapter);
  if (remembered) return remembered;

  const rows = await adapter.query<{ value: string }>('SELECT value FROM settings WHERE key = ?', [SETTINGS_KEY]);
  if (rows.length === 0) return null;
  try {
    const raw = JSON.parse(rows[0].value);
    if (raw?.v !== FORMAT_VERSION || typeof raw.positions !== 'object') return null;
    const positions = new Map<string, Point>();
    for (const [id, xy] of Object.entries(raw.positions as Record<string, [number, number]>)) {
      if (Array.isArray(xy) && Number.isFinite(xy[0]) && Number.isFinite(xy[1])) {
        positions.set(id, { x: xy[0], y: xy[1] });
      }
    }
    const layout: SavedLayout = {
      hash: String(raw.hash ?? ''),
      positions,
      pinned: new Set<string>(Array.isArray(raw.pinned) ? raw.pinned : []),
    };
    cache.set(adapter, layout);
    return layout;
  } catch {
    return null;
  }
}

/** Remembers the layout immediately and writes it to the database. */
export async function rememberLayout(adapter: StorageAdapter, layout: SavedLayout): Promise<void> {
  cache.set(adapter, layout);
  const positions: Record<string, [number, number]> = {};
  for (const [id, p] of layout.positions) {
    positions[id] = [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10];
  }
  const value = JSON.stringify({
    v: FORMAT_VERSION,
    hash: layout.hash,
    positions,
    pinned: [...layout.pinned],
  });
  await adapter.execute(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [SETTINGS_KEY, value]
  );
}

/** Discards the saved layout, so the next graph starts from scratch. */
export async function forgetLayout(adapter: StorageAdapter): Promise<void> {
  cache.delete(adapter);
  await adapter.execute('DELETE FROM settings WHERE key = ?', [SETTINGS_KEY]);
}
