/**
 * Multi-scale force engine.
 * F = local link attraction + community attraction + global centering,
 * plus many-body repulsion, collision, and community separation.
 *
 * The simulation is never run continuously: tick() until settled, then stop.
 * reheat() raises alpha again; the caller is responsible for resuming ticks.
 */

import {
  forceSimulation,
  forceLink,
  forceManyBody,
  forceX,
  forceY,
  forceCollide,
  Simulation,
  SimulationNodeDatum,
  SimulationLinkDatum,
} from 'd3-force';
import { GraphData, GraphLink } from './layout';
import { CommunityMap } from './communities';

// Community values were chosen by measurement on the ~2,000-node XL sample
// (see the "XL sample" test): every node ends nearest its own community's
// center, where 48% did before tuning.
export const TUNING = {
  repulsion: -65,
  // Repulsion is ignored beyond this distance, so far-apart clusters and
  // unlinked nodes are not pushed ever further out.
  repulsionRange: 250,
  // Parent/child links are shorter and stiffer than references, so an outline
  // reads as a tight family while references bridge between families.
  linkDistance: { reference: 55, hierarchy: 30 },
  linkStrength: { reference: 0.5, hierarchy: 0.8 },
  // Links between different communities pull at this fraction of their
  // strength, so bridges connect clusters without dragging them together.
  crossCommunityLink: 0.08,
  // Spacing of the community-by-community starting arrangement (cold start only)
  startSpacing: 16,
  collisionPadding: 8,
  communityAttraction: 0.1,
  // Communities are treated as discs of radius `communitySpacing * sqrt(size)`;
  // overlapping discs are pushed apart by `communitySeparation` of the overlap.
  communitySeparation: 0.4,
  communitySpacing: 16,
  communityGap: 60,
  communityMinSize: 3,
  communityMaxSeparated: 40,
  centerGravity: 0.04,
  velocityDecay: 0.4,
  settleAlpha: 0.005,
};

interface SimNode extends SimulationNodeDatum {
  id: string;
  community: string;
  radius: number;
}

interface SimLink extends SimulationLinkDatum<SimNode> {
  kind: GraphLink['kind'];
}

interface SeparatedCommunity {
  id: string;
  nodes: SimNode[];
  radius: number;
}

export interface Point {
  x: number;
  y: number;
}

/** Positions (and pins) carried over from an earlier layout of a similar graph. */
export interface LayoutSeed {
  positions: Map<string, Point>;
  pinned?: Iterable<string>;
}

/** Deterministic pseudo-random number in [0, 1) derived from a string. */
function unitHash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

const SEED_JITTER = 30;
const SEED_MARGIN = 60;

/**
 * Gives every node a starting position from a previous layout.
 * Nodes the layout already knows keep their place. A new node starts beside
 * the neighbours it is linked to; a new node with no placed neighbours starts
 * on a ring just outside the existing graph. Returns an empty map when the
 * previous layout knows none of the current nodes.
 */
export function placeNodes(data: GraphData, known: Map<string, Point>): Map<string, Point> {
  const placed = new Map<string, Point>();
  for (const n of data.nodes) {
    const p = known.get(n.id);
    if (p) placed.set(n.id, { x: p.x, y: p.y });
  }
  if (placed.size === 0 || placed.size === data.nodes.length) return placed;

  const neighbours = new Map<string, string[]>();
  const link = (a: string, b: string) => {
    if (!neighbours.has(a)) neighbours.set(a, []);
    neighbours.get(a)!.push(b);
  };
  for (const l of data.links) {
    link(l.source, l.target);
    link(l.target, l.source);
  }

  // Work outward from placed nodes so a new child of a new parent is reached too
  let pending = data.nodes.filter((n) => !placed.has(n.id)).map((n) => n.id);
  while (pending.length > 0) {
    const stillPending: string[] = [];
    const round = new Map<string, Point>();
    for (const id of pending) {
      let sx = 0;
      let sy = 0;
      let count = 0;
      for (const other of neighbours.get(id) || []) {
        const p = placed.get(other);
        if (!p) continue;
        sx += p.x;
        sy += p.y;
        count++;
      }
      if (count === 0) {
        stillPending.push(id);
        continue;
      }
      const angle = unitHash(id) * Math.PI * 2;
      const distance = SEED_JITTER * (0.5 + unitHash(`${id}/r`) * 0.5);
      round.set(id, {
        x: sx / count + Math.cos(angle) * distance,
        y: sy / count + Math.sin(angle) * distance,
      });
    }
    for (const [id, p] of round) placed.set(id, p);
    if (round.size === 0) break;
    pending = stillPending;
  }

  const unreached = data.nodes.filter((n) => !placed.has(n.id));
  if (unreached.length > 0) {
    let cx = 0;
    let cy = 0;
    for (const p of placed.values()) {
      cx += p.x;
      cy += p.y;
    }
    cx /= placed.size;
    cy /= placed.size;
    let reach = 0;
    for (const p of placed.values()) reach = Math.max(reach, Math.hypot(p.x - cx, p.y - cy));
    for (const n of unreached) {
      const angle = unitHash(n.id) * Math.PI * 2;
      placed.set(n.id, {
        x: cx + Math.cos(angle) * (reach + SEED_MARGIN),
        y: cy + Math.sin(angle) * (reach + SEED_MARGIN),
      });
    }
  }
  return placed;
}

/**
 * Starting positions for a layout with no history: each community starts as
 * its own compact disc, discs laid out on a spiral from the largest outward.
 * Starting untangled lets the simulation refine clusters instead of having to
 * pull them out of one another.
 */
export function communityStart(nodeIds: string[], communityOf: Map<string, string>): Map<string, Point> {
  const groups = new Map<string, string[]>();
  for (const id of nodeIds) {
    const c = communityOf.get(id) || id;
    if (!groups.has(c)) groups.set(c, []);
    groups.get(c)!.push(id);
  }
  const ordered = [...groups.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));

  const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
  const spacing = TUNING.startSpacing;
  const positions = new Map<string, Point>();
  let placedBefore = 0;
  ordered.forEach(([, members], index) => {
    // Distance from the origin grows with the node count already placed, so
    // each disc lands in free space roughly proportional to its own size.
    const ring = spacing * 1.6 * Math.sqrt(placedBefore + members.length / 2);
    const angle = index * GOLDEN_ANGLE;
    const cx = index === 0 ? 0 : Math.cos(angle) * ring;
    const cy = index === 0 ? 0 : Math.sin(angle) * ring;
    const sorted = [...members].sort();
    sorted.forEach((id, j) => {
      const r = spacing * 0.6 * Math.sqrt(j + 0.5);
      const a = j * GOLDEN_ANGLE;
      positions.set(id, { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
    });
    placedBefore += members.length;
  });
  return positions;
}

export function nodeRadius(degree: number): number {
  // Logarithmic scale: 2–3px peripheral, 3–5px regular, 6–9px hubs
  return Math.min(9, 2 + Math.log1p(degree) * 1.6);
}

const endId = (end: SimLink['source']): string => (typeof end === 'object' ? (end as SimNode).id : String(end));

export class ForceEngine {
  private sim: Simulation<SimNode, SimLink>;
  private nodeById = new Map<string, SimNode>();
  private centers = new Map<string, Point>();
  private members = new Map<string, SimNode[]>();
  positions = new Map<string, Point>();
  /** Nodes that had no position in the seed layout (all of them when there was no seed). */
  readonly unseededCount: number;

  constructor(data: GraphData, communityMap: CommunityMap, seed?: LayoutSeed) {
    const { communityOf } = communityMap;

    const seeded = seed ? placeNodes(data, seed.positions) : new Map<string, Point>();
    const pinned = new Set(seeded.size > 0 ? seed?.pinned || [] : []);
    const start =
      seeded.size > 0
        ? seeded
        : communityStart(
            data.nodes.map((n) => n.id),
            communityOf
          );
    this.unseededCount = data.nodes.filter((n) => !seed?.positions.has(n.id)).length;

    const nodes: SimNode[] = data.nodes.map((n) => {
      const node: SimNode = {
        id: n.id,
        community: communityOf.get(n.id) || n.id,
        radius: nodeRadius(n.degree),
      };
      const p = start.get(n.id);
      if (p) {
        node.x = p.x;
        node.y = p.y;
        if (pinned.has(n.id)) {
          node.fx = p.x;
          node.fy = p.y;
        }
      }
      return node;
    });
    for (const n of nodes) this.nodeById.set(n.id, n);

    const links: SimLink[] = data.links
      .filter((l) => this.nodeById.has(l.source) && this.nodeById.has(l.target))
      .map((l) => ({ source: l.source, target: l.target, kind: l.kind }));

    // Links per node: a link's pull is divided by the smaller end's count so
    // a hub with many links is not dragged into a knot by all of them at once.
    const linkCount = new Map<string, number>();
    for (const l of links) {
      for (const id of [l.source as string, l.target as string]) {
        linkCount.set(id, (linkCount.get(id) || 0) + 1);
      }
    }

    for (const n of nodes) {
      if (!this.members.has(n.community)) this.members.set(n.community, []);
      this.members.get(n.community)!.push(n);
    }

    const centerOf = (id: string): Point => this.centers.get(id) || { x: 0, y: 0 };

    const separated: SeparatedCommunity[] = [...this.members.entries()]
      .filter(([, members]) => members.length >= TUNING.communityMinSize)
      .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
      .slice(0, TUNING.communityMaxSeparated)
      .map(([id, members]) => ({
        id,
        nodes: members,
        radius: TUNING.communitySpacing * Math.sqrt(members.length),
      }));

    // Community separation: two communities whose discs overlap are pushed
    // apart along their center-to-center axis, the smaller one moving more.
    const pushX = new Float64Array(separated.length);
    const pushY = new Float64Array(separated.length);
    const separation = (alpha: number) => {
      pushX.fill(0);
      pushY.fill(0);
      for (let i = 0; i < separated.length; i++) {
        for (let j = i + 1; j < separated.length; j++) {
          const a = separated[i];
          const b = separated[j];
          const ca = centerOf(a.id);
          const cb = centerOf(b.id);
          let dx = ca.x - cb.x;
          let dy = ca.y - cb.y;
          let dist = Math.hypot(dx, dy);
          if (dist < 1) {
            // Coincident centers: pick a fixed direction per pair
            const angle = (((i * 31 + j * 17) % 360) * Math.PI) / 180;
            dx = Math.cos(angle);
            dy = Math.sin(angle);
            dist = 1;
          }
          const overlap = a.radius + b.radius + TUNING.communityGap - dist;
          if (overlap <= 0) continue;

          const push = overlap * TUNING.communitySeparation * alpha;
          const total = a.nodes.length + b.nodes.length;
          const ux = dx / dist;
          const uy = dy / dist;
          pushX[i] += ux * push * (b.nodes.length / total);
          pushY[i] += uy * push * (b.nodes.length / total);
          pushX[j] -= ux * push * (a.nodes.length / total);
          pushY[j] -= uy * push * (a.nodes.length / total);
        }
      }
      // Apply each community's combined push to its members once
      for (let i = 0; i < separated.length; i++) {
        if (pushX[i] === 0 && pushY[i] === 0) continue;
        for (const n of separated[i].nodes) {
          n.vx = (n.vx || 0) + pushX[i];
          n.vy = (n.vy || 0) + pushY[i];
        }
      }
    };

    // Community attraction: every member is drawn toward its community's
    // current center. (d3's forceX/forceY read their target only once, at
    // setup, so they cannot follow a center that moves.)
    const cohesion = (alpha: number) => {
      const k = TUNING.communityAttraction * alpha;
      for (const [id, members] of this.members) {
        if (members.length < 2) continue;
        const c = centerOf(id);
        for (const n of members) {
          n.vx = (n.vx || 0) + (c.x - (n.x || 0)) * k;
          n.vy = (n.vy || 0) + (c.y - (n.y || 0)) * k;
        }
      }
    };

    this.sim = forceSimulation<SimNode, SimLink>(nodes)
      .force(
        'link',
        forceLink<SimNode, SimLink>(links)
          .id((d) => d.id)
          .distance((l) => TUNING.linkDistance[l.kind])
          .strength((l) => {
            const fewest = Math.min(
              linkCount.get(endId(l.source)) || 1,
              linkCount.get(endId(l.target)) || 1
            );
            const source = this.nodeById.get(endId(l.source));
            const target = this.nodeById.get(endId(l.target));
            const bridge = source && target && source.community !== target.community;
            return (TUNING.linkStrength[l.kind] / fewest) * (bridge ? TUNING.crossCommunityLink : 1);
          })
      )
      .force('charge', forceManyBody().strength(TUNING.repulsion).distanceMax(TUNING.repulsionRange))
      .force('collide', forceCollide<SimNode>((d) => d.radius + TUNING.collisionPadding))
      .force('cohesion', cohesion)
      .force('separation', separation)
      .force('centerX', forceX(0).strength(TUNING.centerGravity))
      .force('centerY', forceY(0).strength(TUNING.centerGravity))
      .velocityDecay(TUNING.velocityDecay)
      .stop();

    this.syncPositions(nodes);
    this.updateCenters();
  }
  // Note: centers are refreshed after every tick, so forces read last tick's centers.

  private syncPositions(nodes: SimNode[]) {
    for (const n of nodes) {
      this.positions.set(n.id, { x: n.x || 0, y: n.y || 0 });
    }
  }

  private updateCenters() {
    for (const [id, members] of this.members) {
      let sx = 0;
      let sy = 0;
      for (const m of members) {
        sx += m.x || 0;
        sy += m.y || 0;
      }
      this.centers.set(id, { x: sx / members.length, y: sy / members.length });
    }
  }

  /** Advance one tick. Returns true while the simulation is still hot. */
  tick(): boolean {
    this.sim.tick();
    this.syncPositions(this.sim.nodes());
    this.updateCenters();
    return this.sim.alpha() > TUNING.settleAlpha;
  }

  /** Raise alpha to at least `alpha`. Never cools a simulation that is already hotter. */
  reheat(alpha = 0.3) {
    this.sim.alpha(Math.max(this.sim.alpha(), alpha));
  }

  get alpha(): number {
    return this.sim.alpha();
  }

  /** Sets alpha outright: 0 marks a restored layout as already settled. */
  setAlpha(alpha: number) {
    this.sim.alpha(alpha);
  }

  /** Holds a node at a position; it stays there until unpinned. */
  pin(id: string, x: number, y: number) {
    const node = this.nodeById.get(id);
    if (node) {
      node.fx = x;
      node.fy = y;
    }
  }

  unpin(id: string) {
    const node = this.nodeById.get(id);
    if (node) {
      node.fx = null;
      node.fy = null;
    }
  }

  isPinned(id: string): boolean {
    return this.nodeById.get(id)?.fx != null;
  }

  pinnedIds(): Set<string> {
    const ids = new Set<string>();
    for (const n of this.nodeById.values()) {
      if (n.fx != null) ids.add(n.id);
    }
    return ids;
  }

  getCenter(communityId: string): Point {
    return this.centers.get(communityId) || { x: 0, y: 0 };
  }

  /** Bounding box of all positions (for fit-to-view). */
  bounds(): { minX: number; maxX: number; minY: number; maxY: number } {
    if (this.positions.size === 0) return { minX: 0, maxX: 1, minY: 0, maxY: 1 };
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of this.positions.values()) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    return { minX, maxX, minY, maxY };
  }
}
