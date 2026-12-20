/**
 * Nebula renderer (2D canvas).
 * Warm charcoal background, star dust, logarithmic node sizes, thin
 * low-opacity edges, and zoom-progressive label revelation.
 * Glow is reserved for hubs, hovered nodes, and the selected node.
 */

import { GraphData, GraphNode } from './layout';
import { CommunityMap } from './communities';
import { Point, nodeRadius } from './physics';

export interface Transform {
  x: number;
  y: number;
  k: number;
}

export interface RenderState {
  data: GraphData;
  positions: Map<string, Point>;
  communities: CommunityMap;
  transform: Transform;
  hoveredId: string | null;
  selectedId: string | null;
  focusSet: Set<string> | null;
  pinned: Set<string>;
  activeTag: string | null;
  searchMatches: Set<string>;
  stardust: Array<{ x: number; y: number; r: number; alpha: number }>;
  width: number;
  height: number;
  accent: string;
  textColor: string;
  /** Theme colours read from CSS variables; the dark defaults below apply without it. */
  palette?: GraphPalette;
}

export interface GraphPalette {
  background: string;
  edge: string;
  defaultNode: string;
  /** Colour of day notes; falls back to the accent */
  day?: string;
  /** Thin outline that separates a node from the edges under it; 'transparent' for none */
  ring?: string;
  tags: Record<string, string>;
}

const TAG_COLORS: Record<string, string> = {
  task: '#8fd18b',
  book: '#e8b86a',
  person: '#8cc4f0',
  meeting: '#e8856a',
  project: '#c4b2ff',
  idea: '#c4b2ff',
  habit: '#8fd18b',
  goal: '#e8b86a',
};
const DEFAULT_NODE = '#9a948a';
const EDGE_GREY = '#9aa3a8';

export function nodeColor(
  n: { kind: string; tagNames: string[]; hasChildren: boolean },
  accent: string,
  palette?: GraphPalette
): string {
  if (n.kind === 'day') return palette?.day || accent;
  const tags = palette?.tags ?? TAG_COLORS;
  for (const t of n.tagNames) {
    if (tags[t]) return tags[t];
  }
  return palette?.defaultNode ?? DEFAULT_NODE;
}

function glow(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  return g;
}

export function drawGraph(ctx: CanvasRenderingContext2D, state: RenderState) {
  const {
    data, positions, communities, transform, hoveredId, selectedId,
    focusSet, pinned, activeTag, searchMatches, stardust, width, height, accent, textColor, palette,
  } = state;

  // Graph background follows the theme (deep graphite in dark, near-white in light)
  ctx.fillStyle = palette?.background ?? '#100F12';
  ctx.fillRect(0, 0, width, height);

  ctx.save();
  ctx.translate(transform.x, transform.y);
  ctx.scale(transform.k, transform.k);

  // Star dust: decorative depth, not data
  for (const d of stardust) {
    ctx.globalAlpha = d.alpha;
    ctx.fillStyle = textColor;
    ctx.beginPath();
    ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  const nodeById = new Map(data.nodes.map((n) => [n.id, n]));
  const dimmed = (id: string): number => {
    if (focusSet && !focusSet.has(id)) return 0.05;
    if (activeTag) {
      const n = nodeById.get(id);
      if (!n || !n.tagNames.includes(activeTag)) return 0.07;
    }
    return 1;
  };

  // Edges
  for (const l of data.links) {
    const a = positions.get(l.source);
    const b = positions.get(l.target);
    if (!a || !b) continue;
    const dim = Math.min(dimmed(l.source), dimmed(l.target));
    if (dim < 0.2) continue;

    const crossCommunity =
      communities.communityOf.get(l.source) !== communities.communityOf.get(l.target);
    const isHovered = hoveredId === l.source || hoveredId === l.target;
    const isSelected = selectedId === l.source || selectedId === l.target;

    // Parent/child links are structure, not statements: keep them quieter
    let alpha = l.kind === 'hierarchy' ? 0.08 : crossCommunity ? 0.2 : 0.11;
    let color = palette?.edge ?? EDGE_GREY;
    if (isSelected) {
      alpha = 0.85;
      color = accent;
    } else if (isHovered) {
      alpha = 0.75;
      color = nodeColor(nodeById.get(l.source)!, accent, palette);
    }
    ctx.globalAlpha = alpha * dim;
    ctx.strokeStyle = color;
    ctx.lineWidth = 0.65;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // Nodes
  for (const n of data.nodes) {
    const p = positions.get(n.id);
    if (!p) continue;
    const dim = dimmed(n.id);
    const color = nodeColor(n, accent, palette);
    const isSelected = selectedId === n.id;
    const isHovered = hoveredId === n.id;
    const isHub = n.degree >= 6;
    const r = isSelected ? Math.min(11, nodeRadius(n.degree) + 3) : nodeRadius(n.degree);

    // Glow only for hubs, hover, and selection — never every node
    if (isSelected || isHovered || isHub) {
      ctx.globalAlpha = (isSelected ? 0.5 : isHovered ? 0.35 : 0.12) * dim;
      ctx.fillStyle = glow(ctx, p.x, p.y, r * (isSelected ? 5 : 3.5), color);
      ctx.beginPath();
      ctx.arc(p.x, p.y, r * (isSelected ? 5 : 3.5), 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.globalAlpha = (n.hasChildren ? 1 : 0.85) * dim;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
    ctx.fill();

    if (palette?.ring && palette.ring !== 'transparent') {
      ctx.globalAlpha = dim;
      ctx.strokeStyle = palette.ring;
      ctx.lineWidth = 1.5 / transform.k;
      ctx.stroke();
    }

    // Pinned nodes carry a small square frame: they hold their place in the layout
    if (pinned.has(n.id)) {
      ctx.globalAlpha = 0.6 * dim;
      ctx.strokeStyle = textColor;
      ctx.lineWidth = 1 / transform.k;
      ctx.strokeRect(p.x - r - 2, p.y - r - 2, (r + 2) * 2, (r + 2) * 2);
    }

    if (isSelected || searchMatches.has(n.id)) {
      ctx.globalAlpha = dim;
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.4 / transform.k;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 4, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;

  ctx.restore();

  // Zoom-progressive labels. Drawn in screen space so text stays the same
  // readable size at every zoom level; which labels appear depends on zoom.
  const k = transform.k;
  const zoomLevel = k < 0.6 ? 'universe' : k < 1.5 ? 'community' : 'details';
  const toScreen = (p: Point): Point => ({ x: p.x * k + transform.x, y: p.y * k + transform.y });
  const LABEL_MARGIN = 80;
  const onScreen = (s: Point) =>
    s.x > -LABEL_MARGIN && s.x < width + LABEL_MARGIN && s.y > -LABEL_MARGIN && s.y < height + LABEL_MARGIN;

  ctx.textAlign = 'center';
  ctx.fillStyle = textColor;

  // A label is drawn only if its box is clear of every label already placed,
  // so the order below is a priority order: communities, then nodes by degree.
  const placed: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
  const tryPlace = (text: string, x: number, y: number, alpha: number): boolean => {
    const half = ctx.measureText(text).width / 2 + LABEL_PADDING;
    const box = { x0: x - half, x1: x + half, y0: y - LABEL_HEIGHT, y1: y + LABEL_PADDING };
    for (const p of placed) {
      if (box.x0 < p.x1 && box.x1 > p.x0 && box.y0 < p.y1 && box.y1 > p.y0) return false;
    }
    placed.push(box);
    ctx.globalAlpha = alpha;
    ctx.fillText(text, x, y);
    return true;
  };

  // Hubs whose title is already on screen as their community's label
  const namedByCommunity = new Set<string>();
  if (zoomLevel === 'universe') {
    // Community labels at their centers of gravity
    ctx.font = '11px "JetBrains Mono", monospace';
    for (const c of communities.communities.slice(0, 12)) {
      const center = communitiesCenter(c.nodeIds, positions);
      if (!center) continue;
      const sc = toScreen(center);
      const shown = onScreen(sc) && tryPlace(c.label, sc.x, sc.y, 0.55);
      if (shown && !c.label.startsWith('#')) namedByCommunity.add(c.id);
    }
  }

  ctx.font = '11px Inter, sans-serif';
  const minDegree = zoomLevel === 'universe' ? 10 : zoomLevel === 'community' ? 3 : 0;
  for (const n of byDegree(data)) {
    if (placed.length >= MAX_LABELS) break;
    const forced = n.id === selectedId || n.id === hoveredId;
    if (n.degree < minDegree && !forced) {
      // Sorted by degree: nothing further down qualifies unless it is forced
      if (!selectedId && !hoveredId) break;
      continue;
    }
    if (dimmed(n.id) < 0.2) continue;
    if (!forced && namedByCommunity.has(n.id)) continue;

    const p = positions.get(n.id);
    if (!p) continue;
    const sp = toScreen(p);
    if (!onScreen(sp)) continue;
    tryPlace(n.title.slice(0, 30), sp.x, sp.y + nodeRadius(n.degree) * k + 13, n.hasChildren ? 0.95 : 0.7);
  }
  ctx.globalAlpha = 1;
}

const LABEL_HEIGHT = 12;
const LABEL_PADDING = 3;
const MAX_LABELS = 250;

/** Nodes ordered most-connected first, cached per node array. */
const degreeOrder = new WeakMap<GraphNode[], GraphNode[]>();
function byDegree(data: GraphData): GraphNode[] {
  let sorted = degreeOrder.get(data.nodes);
  if (!sorted) {
    sorted = [...data.nodes].sort((x, y) => y.degree - x.degree || x.id.localeCompare(y.id));
    degreeOrder.set(data.nodes, sorted);
  }
  return sorted;
}

function communitiesCenter(nodeIds: string[], positions: Map<string, Point>): Point | null {
  let x = 0;
  let y = 0;
  let count = 0;
  for (const id of nodeIds) {
    const p = positions.get(id);
    if (!p) continue;
    x += p.x;
    y += p.y;
    count++;
  }
  return count > 0 ? { x: x / count, y: y / count } : null;
}
