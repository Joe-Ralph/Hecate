/**
 * Graph-based community detection (Louvain modularity optimisation).
 * Communities emerge from real relationships (references + hierarchy),
 * never from a fixed geometric arrangement.
 *
 * The result is deterministic and does not depend on the order in which
 * nodes or links are listed.
 */

import { GraphData, GraphLink } from './layout';

export interface Community {
  /** Id of the community's most-connected node. */
  id: string;
  nodeIds: string[];
  label: string;
}

export interface CommunityMap {
  communityOf: Map<string, string>;
  communities: Community[];
}

export const COMMUNITY_TUNING = {
  /**
   * How strongly each kind of link binds two nodes into the same community.
   * Parent/child links count double: with equal weights a single reference is
   * enough to pull a child out of its parent's community into a pair of its own.
   */
  linkWeight: { reference: 1, hierarchy: 2 } as Record<GraphLink['kind'], number>,
  /** Above 1 favours more, smaller communities; below 1 fewer, larger ones. */
  resolution: 1,
  maxLevels: 20,
  maxSweeps: 50,
};

interface WeightedGraph {
  /** Per node: neighbour indices and matching link weights (no self entries). */
  neighbours: number[][];
  weights: number[][];
  /** Weight of links folded inside each node by earlier aggregation. */
  internal: number[];
}

const EPSILON = 1e-10;

/**
 * One Louvain level: moves nodes between communities while modularity improves.
 * Returns the community index of each node, or null if nothing moved.
 */
function moveNodes(graph: WeightedGraph, resolution: number, maxSweeps: number): number[] | null {
  const n = graph.neighbours.length;
  const degree = new Array<number>(n);
  let totalDegree = 0;
  for (let i = 0; i < n; i++) {
    let d = 2 * graph.internal[i];
    for (const w of graph.weights[i]) d += w;
    degree[i] = d;
    totalDegree += d;
  }
  if (totalDegree === 0) return null;

  const community = Array.from({ length: n }, (_, i) => i);
  const communityDegree = degree.slice();
  const weightTo = new Map<number, number>();
  let movedAny = false;

  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    let moved = false;
    for (let i = 0; i < n; i++) {
      const current = community[i];
      weightTo.clear();
      weightTo.set(current, 0);
      const neighbours = graph.neighbours[i];
      const weights = graph.weights[i];
      for (let e = 0; e < neighbours.length; e++) {
        const c = community[neighbours[e]];
        weightTo.set(c, (weightTo.get(c) || 0) + weights[e]);
      }

      communityDegree[current] -= degree[i];
      const scale = (resolution * degree[i]) / totalDegree;
      let best = current;
      let bestGain = weightTo.get(current)! - communityDegree[current] * scale;
      for (const [c, w] of weightTo) {
        if (c === current) continue;
        const gain = w - communityDegree[c] * scale;
        // Ties go to the lower index so the outcome never depends on Map order
        if (gain > bestGain + EPSILON || (Math.abs(gain - bestGain) <= EPSILON && best !== current && c < best)) {
          best = c;
          bestGain = gain;
        }
      }
      communityDegree[best] += degree[i];
      if (best !== current) {
        community[i] = best;
        moved = true;
        movedAny = true;
      }
    }
    if (!moved) break;
  }
  return movedAny ? community : null;
}

/** Collapses each community into a single node, summing the links between them. */
function aggregate(graph: WeightedGraph, community: number[], count: number): WeightedGraph {
  const internal = new Array<number>(count).fill(0);
  const between: Map<number, number>[] = Array.from({ length: count }, () => new Map());
  for (let i = 0; i < community.length; i++) {
    const ci = community[i];
    internal[ci] += graph.internal[i];
    const neighbours = graph.neighbours[i];
    const weights = graph.weights[i];
    for (let e = 0; e < neighbours.length; e++) {
      const cj = community[neighbours[e]];
      if (ci === cj) {
        // Each inside link is seen from both ends
        internal[ci] += weights[e] / 2;
      } else {
        between[ci].set(cj, (between[ci].get(cj) || 0) + weights[e]);
      }
    }
  }
  return {
    internal,
    neighbours: between.map((m) => [...m.keys()]),
    weights: between.map((m) => [...m.values()]),
  };
}

/** Renumbers arbitrary community indices to 0..k-1 in order of first appearance. */
function compact(community: number[]): number {
  const remap = new Map<number, number>();
  for (let i = 0; i < community.length; i++) {
    let c = remap.get(community[i]);
    if (c === undefined) {
      c = remap.size;
      remap.set(community[i], c);
    }
    community[i] = c;
  }
  return remap.size;
}

/** Community index per node for a weighted, undirected graph. */
function louvain(base: WeightedGraph): number[] {
  const n = base.neighbours.length;
  const membership = Array.from({ length: n }, (_, i) => i);
  let graph = base;
  for (let level = 0; level < COMMUNITY_TUNING.maxLevels; level++) {
    const community = moveNodes(graph, COMMUNITY_TUNING.resolution, COMMUNITY_TUNING.maxSweeps);
    if (!community) break;
    const count = compact(community);
    for (let i = 0; i < n; i++) membership[i] = community[membership[i]];
    if (count === graph.neighbours.length) break;
    graph = aggregate(graph, community, count);
  }

  // Louvain can leave a community in disconnected pieces; split those apart.
  const component = new Array<number>(n).fill(-1);
  let components = 0;
  for (let start = 0; start < n; start++) {
    if (component[start] !== -1) continue;
    component[start] = components;
    const stack = [start];
    while (stack.length > 0) {
      const i = stack.pop()!;
      for (const j of base.neighbours[i]) {
        if (component[j] === -1 && membership[j] === membership[i]) {
          component[j] = components;
          stack.push(j);
        }
      }
    }
    components++;
  }
  return component;
}

function buildWeightedGraph(ids: string[], links: GraphLink[]): WeightedGraph {
  const indexOf = new Map(ids.map((id, i) => [id, i]));
  const merged: Map<number, number>[] = ids.map(() => new Map());
  for (const l of links) {
    const a = indexOf.get(l.source);
    const b = indexOf.get(l.target);
    if (a === undefined || b === undefined || a === b) continue;
    const w = COMMUNITY_TUNING.linkWeight[l.kind] ?? 1;
    merged[a].set(b, (merged[a].get(b) || 0) + w);
    merged[b].set(a, (merged[b].get(a) || 0) + w);
  }
  // Sorted neighbour lists keep the result independent of link order
  const sorted = merged.map((m) => [...m.entries()].sort((x, y) => x[0] - y[0]));
  return {
    internal: ids.map(() => 0),
    neighbours: sorted.map((entries) => entries.map((e) => e[0])),
    weights: sorted.map((entries) => entries.map((e) => e[1])),
  };
}

/**
 * Modularity of a partition: how much more link weight falls inside the
 * communities than chance would put there. Higher is better; range about -0.5..1.
 */
export function modularity(data: GraphData, communityOf: Map<string, string>): number {
  const ids = data.nodes.map((n) => n.id);
  const graph = buildWeightedGraph(ids, data.links);
  let totalDegree = 0;
  const inside = new Map<string, number>();
  const degreeSum = new Map<string, number>();
  for (let i = 0; i < ids.length; i++) {
    const c = communityOf.get(ids[i]) ?? ids[i];
    for (let e = 0; e < graph.neighbours[i].length; e++) {
      const w = graph.weights[i][e];
      totalDegree += w;
      degreeSum.set(c, (degreeSum.get(c) || 0) + w);
      const other = ids[graph.neighbours[i][e]];
      if ((communityOf.get(other) ?? other) === c) inside.set(c, (inside.get(c) || 0) + w);
    }
  }
  if (totalDegree === 0) return 0;
  let q = 0;
  for (const [c, d] of degreeSum) {
    q += (inside.get(c) || 0) / totalDegree - (d / totalDegree) ** 2;
  }
  return q;
}

export function detectCommunities(data: GraphData): CommunityMap {
  const ids = data.nodes.map((n) => n.id).sort();
  const membership = louvain(buildWeightedGraph(ids, data.links));

  const groups = new Map<number, string[]>();
  for (let i = 0; i < ids.length; i++) {
    if (!groups.has(membership[i])) groups.set(membership[i], []);
    groups.get(membership[i])!.push(ids[i]);
  }

  const nodeById = new Map(data.nodes.map((n) => [n.id, n]));
  const drafts = [...groups.values()].map((nodeIds) => {
    const tagCounts = new Map<string, number>();
    for (const nid of nodeIds) {
      for (const t of nodeById.get(nid)?.tagNames || []) {
        tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
      }
    }
    const topTag = [...tagCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
    const hub = nodeIds
      .map((nid) => nodeById.get(nid)!)
      .sort((a, b) => b.degree - a.degree || a.id.localeCompare(b.id))[0];
    return { id: hub.id, nodeIds, topTag, hubTitle: hub.title.slice(0, 24) };
  });

  // Label: the majority supertag when it singles this community out. If
  // several communities share that tag (or there is none), the tag says
  // nothing, so the community is named after its most-connected node.
  const tagUses = new Map<string, number>();
  for (const d of drafts) {
    if (d.topTag && d.nodeIds.length > 1) tagUses.set(d.topTag, (tagUses.get(d.topTag) || 0) + 1);
  }
  const communities: Community[] = drafts.map((d) => ({
    id: d.id,
    nodeIds: d.nodeIds,
    label: d.topTag && (tagUses.get(d.topTag) || 0) <= 1 ? `#${d.topTag}` : d.hubTitle || 'cluster',
  }));

  communities.sort((a, b) => b.nodeIds.length - a.nodeIds.length || a.id.localeCompare(b.id));

  const communityOf = new Map<string, string>();
  for (const c of communities) {
    for (const nid of c.nodeIds) communityOf.set(nid, c.id);
  }

  return { communityOf, communities };
}
