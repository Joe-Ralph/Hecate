import { describe, it, expect, beforeEach } from 'vitest';
import { MemoryStorageAdapter, HecateDatabase } from '@hecate/storage';
import { buildGraphData, neighborhood, GraphData } from '../src/components/graph/layout';
import { detectCommunities, modularity } from '../src/components/graph/communities';
import { loadSampleXL } from '../src/components/graph/sampleXL';
import { ForceEngine, communityStart, nodeRadius, placeNodes, TUNING } from '../src/components/graph/physics';
import { forgetLayout, recallLayout, rememberLayout, structureHash } from '../src/components/graph/layoutStore';

describe('Graph data assembly', () => {
  let db: HecateDatabase;

  beforeEach(async () => {
    const adapter = new MemoryStorageAdapter();
    await adapter.init();
    db = await HecateDatabase.create(adapter);
  });

  it('builds nodes, reference links, and hierarchy from the database', async () => {
    const parent = await db.nodes.create({ content: 'Parent' });
    const child = await db.nodes.create({ parent_id: parent.id, content: 'Child' });
    const other = await db.nodes.create({ content: `Ref to [[node:${child.id}]]` });

    const data = await buildGraphData(db);
    const ids = data.nodes.map((n) => n.id);
    expect(ids).toContain(parent.id);
    expect(ids).toContain(child.id);
    expect(ids).toContain(other.id);

    expect(
      data.links.some((l) => l.kind === 'reference' && l.source === other.id && l.target === child.id)
    ).toBe(true);
    expect(
      data.links.some((l) => l.kind === 'hierarchy' && l.source === parent.id && l.target === child.id)
    ).toBe(true);
    expect(data.childrenOf.get(parent.id)).toContain(child.id);
    expect(data.childrenOf.get(null)).toContain(parent.id);
    expect(data.nodes.find((n) => n.id === parent.id)?.hasChildren).toBe(true);
    // Degree counts every link: the reference from `other` plus the link to its parent
    expect(data.nodes.find((n) => n.id === child.id)?.degree).toBe(2);
    expect(data.nodes.find((n) => n.id === parent.id)?.degree).toBe(1);
  });

  it('lists a referenced pair once even when the node references it twice', async () => {
    const target = await db.nodes.create({ content: 'Target' });
    const source = await db.nodes.create({ content: `[[node:${target.id}]] and again [[node:${target.id}]]` });

    const data = await buildGraphData(db);
    const between = data.links.filter((l) => l.source === source.id && l.target === target.id);
    expect(between).toHaveLength(1);
  });

  it('excludes soft-deleted nodes and their links', async () => {
    const dead = await db.nodes.create({ content: 'Deleted node' });
    await db.nodes.create({ content: `Link to [[node:${dead.id}]]` });
    await db.nodes.deleteNode(dead.id);

    const data = await buildGraphData(db);
    expect(data.nodes.some((n) => n.id === dead.id)).toBe(false);
    expect(data.links.some((l) => l.target === dead.id)).toBe(false);
  });

  it('neighborhood returns 1–2 hop sets including hierarchy and references', async () => {
    const a = await db.nodes.create({ content: 'A' });
    const b = await db.nodes.create({ parent_id: a.id, content: 'B' });
    const c = await db.nodes.create({ content: `C [[node:${b.id}]]` });
    const far = await db.nodes.create({ content: 'Far' });

    const data = await buildGraphData(db);
    const oneHop = neighborhood(data, a.id, 1);
    expect(oneHop.has(b.id)).toBe(true);
    expect(oneHop.has(c.id)).toBe(false);

    const twoHop = neighborhood(data, a.id, 2);
    expect(twoHop.has(b.id)).toBe(true);
    expect(twoHop.has(c.id)).toBe(true);
    expect(twoHop.has(far.id)).toBe(false);
  });
});

function syntheticTwoClusters(): GraphData {
  // Two tightly linked clusters A and B with one weak bridge
  const nodes: GraphData['nodes'] = [];
  const links: GraphData['links'] = [];
  const childrenOf = new Map<string | null, string[]>();
  for (const prefix of ['a', 'b']) {
    for (let i = 0; i < 8; i++) {
      const id = `${prefix}${i}`;
      nodes.push({ id, title: id, kind: 'content', tagIds: [], tagNames: [prefix === 'a' ? 'task' : 'book'], hasChildren: false, degree: 2 });
      childrenOf.set(null, [...(childrenOf.get(null) || []), id]);
      if (i > 0) links.push({ source: `${prefix}${i - 1}`, target: id, kind: 'reference' });
      links.push({ source: `${prefix}0`, target: id, kind: 'reference' });
    }
  }
  links.push({ source: 'a0', target: 'b0', kind: 'reference' });
  return { nodes, links, childrenOf };
}

describe('Community detection & multi-scale physics', () => {
  it('separates two clusters joined by one bridge and names them by majority tag', () => {
    const data = syntheticTwoClusters();
    const { communities, communityOf } = detectCommunities(data);

    expect(communities.length).toBe(2);
    const communityA = communityOf.get('a0')!;
    const communityB = communityOf.get('b0')!;
    expect(communityA).not.toBe(communityB);
    expect(communityOf.get('a7')).toBe(communityA);
    expect(communityOf.get('b7')).toBe(communityB);

    const labels = communities.map((c) => c.label);
    expect(labels).toContain('#task');
    expect(labels).toContain('#book');
  });

  it('simulation is deterministic for identical input', () => {
    const data = syntheticTwoClusters();
    const run = () => {
      const engine = new ForceEngine(data, detectCommunities(data));
      for (let i = 0; i < 50; i++) engine.tick();
      return engine.positions.get('a3')!;
    };
    const p1 = run();
    const p2 = run();
    expect(p1.x).toBeCloseTo(p2.x, 5);
    expect(p1.y).toBeCloseTo(p2.y, 5);
  });

  it('settles: alpha decreases and eventually drops below the settle threshold', () => {
    const data = syntheticTwoClusters();
    const engine = new ForceEngine(data, detectCommunities(data));
    const alphaBefore = engine.alpha;
    for (let i = 0; i < 400; i++) engine.tick();
    expect(engine.alpha).toBeLessThan(alphaBefore);
    expect(engine.tick()).toBe(false); // settled
  });

  it('communities end up as distinct centers of gravity', () => {
    const data = syntheticTwoClusters();
    const cm = detectCommunities(data);
    const engine = new ForceEngine(data, cm);
    for (let i = 0; i < 200; i++) engine.tick();

    const centerA = engine.getCenter(cm.communityOf.get('a0')!);
    const centerB = engine.getCenter(cm.communityOf.get('b0')!);
    // Each member sits closer to its own community center than to the other
    const a3 = engine.positions.get('a3')!;
    const distOwn = Math.hypot(a3.x - centerA.x, a3.y - centerA.y);
    const distOther = Math.hypot(a3.x - centerB.x, a3.y - centerB.y);
    expect(distOwn).toBeLessThan(distOther);
  });

  it('children settle closer to their parent than unrelated nodes do', () => {
    // Two families with no references at all: only hierarchy can shape this layout
    const nodes: GraphData['nodes'] = [];
    const links: GraphData['links'] = [];
    const childrenOf = new Map<string | null, string[]>([[null, ['p', 'q']]]);
    const node = (id: string, degree: number, hasChildren: boolean) =>
      nodes.push({ id, title: id, kind: 'content', tagIds: [], tagNames: [], hasChildren, degree });
    for (const parent of ['p', 'q']) {
      node(parent, 6, true);
      childrenOf.set(parent, []);
      for (let i = 0; i < 6; i++) {
        const id = `${parent}${i}`;
        node(id, 1, false);
        childrenOf.get(parent)!.push(id);
        links.push({ source: parent, target: id, kind: 'hierarchy' });
      }
    }
    const data: GraphData = { nodes, links, childrenOf };
    const engine = new ForceEngine(data, detectCommunities(data));
    for (let i = 0; i < 300; i++) engine.tick();

    const dist = (a: string, b: string) => {
      const pa = engine.positions.get(a)!;
      const pb = engine.positions.get(b)!;
      return Math.hypot(pa.x - pb.x, pa.y - pb.y);
    };
    for (let i = 0; i < 6; i++) {
      expect(dist(`p${i}`, 'p')).toBeLessThan(dist(`p${i}`, 'q'));
      expect(dist(`q${i}`, 'q')).toBeLessThan(dist(`q${i}`, 'p'));
    }
  });

  it('community separation keeps clusters apart even with node repulsion switched off', () => {
    const centerDistance = () => {
      const data = syntheticTwoClusters();
      data.links = data.links.filter((l) => !(l.source === 'a0' && l.target === 'b0'));
      const cm = detectCommunities(data);
      const engine = new ForceEngine(data, cm);
      for (let i = 0; i < 300; i++) engine.tick();
      const centerA = engine.getCenter(cm.communityOf.get('a0')!);
      const centerB = engine.getCenter(cm.communityOf.get('b0')!);
      return Math.hypot(centerA.x - centerB.x, centerA.y - centerB.y);
    };

    // Without repulsion, only community separation stands between the two
    // clusters and the pull to the center.
    const saved = { repulsion: TUNING.repulsion, separation: TUNING.communitySeparation };
    try {
      TUNING.repulsion = 0;
      const withSeparation = centerDistance();
      TUNING.communitySeparation = 0;
      const withoutSeparation = centerDistance();

      const discRadius = TUNING.communitySpacing * Math.sqrt(8);
      expect(withSeparation).toBeGreaterThan(2 * discRadius);
      expect(withoutSeparation).toBeLessThan(2 * discRadius);
    } finally {
      TUNING.repulsion = saved.repulsion;
      TUNING.communitySeparation = saved.separation;
    }
  });

  it('reheat never cools a simulation that is already hotter', () => {
    const data = syntheticTwoClusters();
    const engine = new ForceEngine(data, detectCommunities(data));
    const hot = engine.alpha;
    engine.reheat(0.1);
    expect(engine.alpha).toBe(hot);
  });

  it('nodeRadius follows a bounded logarithmic scale', () => {
    expect(nodeRadius(0)).toBeLessThanOrEqual(3);
    expect(nodeRadius(5)).toBeGreaterThan(nodeRadius(0));
    expect(nodeRadius(10000)).toBeLessThanOrEqual(9);
  });

  it('reheat wakes the simulation after it settled', () => {
    const data = syntheticTwoClusters();
    const engine = new ForceEngine(data, detectCommunities(data));
    for (let i = 0; i < 400; i++) engine.tick();
    expect(engine.tick()).toBe(false);

    engine.reheat(0.3);
    expect(engine.alpha).toBeGreaterThan(0.005);
    expect(engine.tick()).toBe(true);
  });

  it('large graph (2k nodes, 6k links) produces finite positions in reasonable time', async () => {
    const adapter = new MemoryStorageAdapter();
    await adapter.init();
    const db = await HecateDatabase.create(adapter);

    const ids: string[] = [];
    for (let i = 0; i < 2000; i++) {
      const n = await db.nodes.create({ content: `Node ${i}` });
      ids.push(n.id);
    }
    for (let i = 0; i < 6000; i++) {
      const a = ids[i % 2000];
      const b = ids[(i * 7 + 13) % 2000];
      if (a !== b) {
        await db.nodes.create({ content: `Link ${i} to [[node:${a}]] and [[node:${b}]]` });
      }
    }

    const data = await buildGraphData(db);
    const engine = new ForceEngine(data, detectCommunities(data));
    const start = Date.now();
    for (let i = 0; i < 100; i++) engine.tick();
    console.log(`100 ticks at ${data.nodes.length} nodes / ${data.links.length} links: ${Date.now() - start}ms`);

    expect(engine.positions.size).toBeGreaterThan(2000);
    for (const p of engine.positions.values()) {
      expect(Number.isFinite(p.x)).toBe(true);
      expect(Number.isFinite(p.y)).toBe(true);
    }
  }, 120000);
});

describe('Stable layout', () => {
  const settle = (engine: ForceEngine, ticks = 400) => {
    for (let i = 0; i < ticks; i++) engine.tick();
  };

  it('a graph restored from its own settled layout starts exactly where it was', () => {
    const data = syntheticTwoClusters();
    const first = new ForceEngine(data, detectCommunities(data));
    settle(first);
    const saved = new Map(first.positions);

    const restored = new ForceEngine(data, detectCommunities(data), { positions: saved });
    expect(restored.unseededCount).toBe(0);
    for (const [id, p] of saved) {
      expect(restored.positions.get(id)).toEqual(p);
    }
  });

  it('a new node starts beside its neighbour and existing nodes barely move', () => {
    const data = syntheticTwoClusters();
    const first = new ForceEngine(data, detectCommunities(data));
    settle(first);
    const saved = new Map(first.positions);

    // Add one child under a3
    data.nodes.push({ id: 'new', title: 'new', kind: 'content', tagIds: [], tagNames: [], hasChildren: false, degree: 1 });
    data.links.push({ source: 'a3', target: 'new', kind: 'hierarchy' });

    const start = placeNodes(data, saved);
    const a3 = saved.get('a3')!;
    const seeded = start.get('new')!;
    expect(Math.hypot(seeded.x - a3.x, seeded.y - a3.y)).toBeLessThanOrEqual(30);

    const engine = new ForceEngine(data, detectCommunities(data), { positions: saved });
    expect(engine.unseededCount).toBe(1);
    engine.setAlpha(0.3);
    settle(engine);

    // The far cluster should be essentially undisturbed by an addition to the other one
    for (let i = 0; i < 8; i++) {
      const before = saved.get(`b${i}`)!;
      const after = engine.positions.get(`b${i}`)!;
      expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeLessThan(25);
    }
  });

  it('a new node with no placed neighbours starts outside the existing graph', () => {
    const data = syntheticTwoClusters();
    const first = new ForceEngine(data, detectCommunities(data));
    settle(first);
    const saved = new Map(first.positions);
    data.nodes.push({ id: 'loner', title: 'loner', kind: 'content', tagIds: [], tagNames: [], hasChildren: false, degree: 0 });

    const start = placeNodes(data, saved);
    let cx = 0;
    let cy = 0;
    for (const p of saved.values()) {
      cx += p.x / saved.size;
      cy += p.y / saved.size;
    }
    const reach = Math.max(...[...saved.values()].map((p) => Math.hypot(p.x - cx, p.y - cy)));
    const loner = start.get('loner')!;
    expect(Math.hypot(loner.x - cx, loner.y - cy)).toBeGreaterThan(reach);
  });

  it('a layout that knows none of the nodes is ignored', () => {
    const data = syntheticTwoClusters();
    const stale = new Map([['gone', { x: 5, y: 5 }]]);
    expect(placeNodes(data, stale).size).toBe(0);
    const engine = new ForceEngine(data, detectCommunities(data), { positions: stale, pinned: ['gone'] });
    expect(engine.unseededCount).toBe(data.nodes.length);
    expect(engine.pinnedIds().size).toBe(0);
  });

  it('a pinned node holds its position while the rest moves, until unpinned', () => {
    const data = syntheticTwoClusters();
    const engine = new ForceEngine(data, detectCommunities(data));
    settle(engine, 100);
    engine.pin('a3', 500, -400);
    engine.reheat(0.3);
    settle(engine);
    expect(engine.positions.get('a3')).toEqual({ x: 500, y: -400 });
    expect(engine.isPinned('a3')).toBe(true);
    expect([...engine.pinnedIds()]).toEqual(['a3']);

    engine.unpin('a3');
    engine.reheat(0.3);
    settle(engine);
    const released = engine.positions.get('a3')!;
    expect(Math.hypot(released.x - 500, released.y + 400)).toBeGreaterThan(50);
  });

  it('pins are restored from a saved layout', () => {
    const data = syntheticTwoClusters();
    const positions = new Map(data.nodes.map((n, i) => [n.id, { x: i * 20, y: 0 }]));
    const engine = new ForceEngine(data, detectCommunities(data), { positions, pinned: ['b2'] });
    engine.setAlpha(0.3);
    settle(engine);
    expect(engine.positions.get('b2')).toEqual(positions.get('b2'));
  });

  it('structureHash ignores order and changes when a link is added', () => {
    const data = syntheticTwoClusters();
    const hash = structureHash(data);
    const shuffled: GraphData = { ...data, nodes: [...data.nodes].reverse(), links: [...data.links].reverse() };
    expect(structureHash(shuffled)).toBe(hash);

    const extended: GraphData = { ...data, links: [...data.links, { source: 'a5', target: 'b5', kind: 'reference' }] };
    expect(structureHash(extended)).not.toBe(hash);
  });

  it('a saved layout survives a round trip through the database', async () => {
    const adapter = new MemoryStorageAdapter();
    await adapter.init();
    await HecateDatabase.create(adapter);
    expect(await recallLayout(adapter)).toBeNull();

    await rememberLayout(adapter, {
      hash: 'h1',
      positions: new Map([['n1', { x: 12.34, y: -7.06 }]]),
      pinned: new Set(['n1']),
    });

    // Read it back as a fresh session would: straight from the settings table
    const binary = await adapter.exportBinary();
    const reopened = new MemoryStorageAdapter();
    await reopened.init(binary);
    const layout = await recallLayout(reopened);
    expect(layout?.hash).toBe('h1');
    expect(layout?.positions.get('n1')).toEqual({ x: 12.3, y: -7.1 });
    expect(layout?.pinned.has('n1')).toBe(true);

    await forgetLayout(reopened);
    expect(await recallLayout(reopened)).toBeNull();
  });
});

describe('Louvain community detection', () => {
  const plain = (id: string, tagNames: string[] = [], degree = 1): GraphData['nodes'][number] => ({
    id, title: id, kind: 'content', tagIds: [], tagNames, hasChildren: false, degree,
  });
  const graph = (nodes: GraphData['nodes'], links: GraphData['links']): GraphData => ({
    nodes, links, childrenOf: new Map(),
  });

  /** `count` cliques of `size` nodes, each joined to the next by a single link. */
  function ringOfCliques(count: number, size: number): GraphData {
    const nodes: GraphData['nodes'] = [];
    const links: GraphData['links'] = [];
    for (let c = 0; c < count; c++) {
      for (let i = 0; i < size; i++) {
        nodes.push(plain(`c${c}n${i}`));
        for (let j = 0; j < i; j++) links.push({ source: `c${c}n${j}`, target: `c${c}n${i}`, kind: 'reference' });
      }
      links.push({ source: `c${c}n0`, target: `c${(c + 1) % count}n1`, kind: 'reference' });
    }
    return graph(nodes, links);
  }

  const partition = (data: GraphData) =>
    detectCommunities(data).communities.map((c) => [...c.nodeIds].sort().join(',')).sort();

  it('finds every clique in a ring of cliques', () => {
    const data = ringOfCliques(6, 5);
    const { communities, communityOf } = detectCommunities(data);
    expect(communities).toHaveLength(6);
    for (let c = 0; c < 6; c++) {
      const own = communityOf.get(`c${c}n0`);
      for (let i = 1; i < 5; i++) expect(communityOf.get(`c${c}n${i}`)).toBe(own);
    }
    expect(modularity(data, communityOf)).toBeGreaterThan(0.7);
  });

  it('gives the same partition whatever order nodes and links arrive in', () => {
    const data = ringOfCliques(5, 6);
    const shuffled = graph([...data.nodes].reverse(), [...data.links].reverse().map((l) => ({ ...l, source: l.target, target: l.source })));
    expect(partition(shuffled)).toEqual(partition(data));
  });

  it('keeps a parent and all its children together', () => {
    const nodes = [plain('hub', [], 8)];
    const links: GraphData['links'] = [];
    for (let i = 0; i < 8; i++) {
      nodes.push(plain(`leaf${i}`));
      links.push({ source: 'hub', target: `leaf${i}`, kind: 'hierarchy' });
    }
    const { communities } = detectCommunities(graph(nodes, links));
    expect(communities).toHaveLength(1);
    expect(communities[0].id).toBe('hub');
  });

  it('keeps two families apart when a single reference joins them', () => {
    const nodes: GraphData['nodes'] = [];
    const links: GraphData['links'] = [];
    for (const family of ['x', 'y']) {
      nodes.push(plain(family, [], 6));
      for (let i = 0; i < 6; i++) {
        nodes.push(plain(`${family}${i}`));
        links.push({ source: family, target: `${family}${i}`, kind: 'hierarchy' });
      }
    }
    links.push({ source: 'x3', target: 'y4', kind: 'reference' });
    const { communities, communityOf } = detectCommunities(graph(nodes, links));
    expect(communities).toHaveLength(2);
    expect(communityOf.get('x3')).toBe(communityOf.get('x'));
    expect(communityOf.get('y4')).toBe(communityOf.get('y'));
  });

  it('leaves unlinked nodes as their own communities', () => {
    const data = graph([plain('a', [], 0), plain('b', [], 0), plain('c'), plain('d')], [
      { source: 'c', target: 'd', kind: 'reference' },
    ]);
    const { communities, communityOf } = detectCommunities(data);
    expect(communities).toHaveLength(3);
    expect(communityOf.get('a')).toBe('a');
    expect(communityOf.get('c')).toBe(communityOf.get('d'));
  });

  it('every community is connected', () => {
    const data = ringOfCliques(8, 4);
    const { communities } = detectCommunities(data);
    for (const c of communities) {
      const members = new Set(c.nodeIds);
      const seen = new Set([c.nodeIds[0]]);
      const stack = [c.nodeIds[0]];
      while (stack.length > 0) {
        const id = stack.pop()!;
        for (const l of data.links) {
          const other = l.source === id ? l.target : l.target === id ? l.source : null;
          if (other && members.has(other) && !seen.has(other)) {
            seen.add(other);
            stack.push(other);
          }
        }
      }
      expect(seen.size).toBe(members.size);
    }
  });

  it('names communities by hub when they share a majority tag', () => {
    const nodes: GraphData['nodes'] = [];
    const links: GraphData['links'] = [];
    for (const family of ['Apollo', 'Hermes']) {
      nodes.push(plain(family, ['task'], 5));
      for (let i = 0; i < 5; i++) {
        nodes.push(plain(`${family} step ${i}`, ['task']));
        links.push({ source: family, target: `${family} step ${i}`, kind: 'hierarchy' });
      }
    }
    const labels = detectCommunities(graph(nodes, links)).communities.map((c) => c.label).sort();
    expect(labels).toEqual(['Apollo', 'Hermes']);
  });

  it('handles 20,000 nodes quickly', () => {
    const data = ringOfCliques(2000, 10);
    const start = performance.now();
    const { communities } = detectCommunities(data);
    const elapsed = performance.now() - start;
    console.log(`Louvain at ${data.nodes.length} nodes / ${data.links.length} links: ${elapsed.toFixed(0)}ms, ${communities.length} communities`);
    expect(elapsed).toBeLessThan(3000);
    // Louvain's resolution limit merges neighbouring cliques at this scale;
    // what matters is that no clique is ever split across communities.
    const { communityOf } = detectCommunities(data);
    for (let c = 0; c < 2000; c += 97) {
      for (let i = 1; i < 10; i++) expect(communityOf.get(`c${c}n${i}`)).toBe(communityOf.get(`c${c}n0`));
    }
  });
});

describe('Community-aware layout', () => {
  it('a cold start places each community as its own separate disc', () => {
    const communityOf = new Map<string, string>();
    const ids: string[] = [];
    for (const c of ['a', 'b', 'c']) {
      for (let i = 0; i < 20; i++) {
        ids.push(`${c}${i}`);
        communityOf.set(`${c}${i}`, c);
      }
    }
    const start = communityStart(ids, communityOf);
    expect(start.size).toBe(60);

    const center = (c: string) => {
      let x = 0;
      let y = 0;
      for (let i = 0; i < 20; i++) {
        const p = start.get(`${c}${i}`)!;
        x += p.x / 20;
        y += p.y / 20;
      }
      return { x, y };
    };
    // Every node starts nearer its own community's center than any other's
    const centers = { a: center('a'), b: center('b'), c: center('c') };
    for (const id of ids) {
      const p = start.get(id)!;
      const own = communityOf.get(id)! as 'a' | 'b' | 'c';
      const dist = (k: 'a' | 'b' | 'c') => Math.hypot(p.x - centers[k].x, p.y - centers[k].y);
      for (const other of ['a', 'b', 'c'] as const) {
        if (other !== own) expect(dist(own)).toBeLessThan(dist(other));
      }
    }
  });

  it('XL sample: communities settle as separate clusters', async () => {
    const adapter = new MemoryStorageAdapter();
    await adapter.init();
    const db = await HecateDatabase.create(adapter);
    await loadSampleXL(db);
    const data = await buildGraphData(db);
    const cm = detectCommunities(data);
    const engine = new ForceEngine(data, cm);
    let ticks = 0;
    while (engine.tick() && ticks < 600) ticks++;

    const clusters = cm.communities.filter((c) => c.nodeIds.length >= 3);
    const centers = clusters.map((c) => engine.getCenter(c.id));
    let nearestIsOwn = 0;
    let total = 0;
    const reach: number[] = [];
    clusters.forEach((c, own) => {
      const distances: number[] = [];
      for (const id of c.nodeIds) {
        const p = engine.positions.get(id)!;
        const toCenter = centers.map((q) => Math.hypot(p.x - q.x, p.y - q.y));
        distances.push(toCenter[own]);
        total++;
        if (toCenter.every((d, i) => i === own || d > toCenter[own])) nearestIsOwn++;
      }
      distances.sort((a, b) => a - b);
      reach.push(distances[Math.floor(distances.length * 0.9)]);
    });
    // Pairs whose centers are closer than the two clusters' combined reach
    let overlapping = 0;
    let pairs = 0;
    for (let i = 0; i < clusters.length; i++) {
      for (let j = i + 1; j < clusters.length; j++) {
        pairs++;
        const d = Math.hypot(centers[i].x - centers[j].x, centers[i].y - centers[j].y);
        if (d < reach[i] + reach[j]) overlapping++;
      }
    }
    const bounds = engine.bounds();
    console.log(
      `XL sample: ${((100 * nearestIsOwn) / total).toFixed(1)}% nearest own center, ${overlapping}/${pairs} overlapping pairs, extent ${(bounds.maxX - bounds.minX).toFixed(0)}x${(bounds.maxY - bounds.minY).toFixed(0)}, ${ticks} ticks`
    );
    expect(nearestIsOwn / total).toBeGreaterThan(0.95);
    expect(overlapping / pairs).toBeLessThan(0.05);
  }, 120000);

  it('a link between communities pulls less than one inside a community', () => {
    // Two triangles; a3 is linked once into its own triangle and once across.
    const mk = (crossKind: 'own' | 'other') => {
      const nodes: GraphData['nodes'] = [];
      const links: GraphData['links'] = [];
      for (const p of ['a', 'b']) {
        for (let i = 0; i < 6; i++) {
          nodes.push({ id: `${p}${i}`, title: p + i, kind: 'content', tagIds: [], tagNames: [], hasChildren: false, degree: 5 });
          for (let j = 0; j < i; j++) links.push({ source: `${p}${j}`, target: `${p}${i}`, kind: 'reference' });
        }
      }
      links.push({ source: 'a0', target: 'b0', kind: 'reference' });
      return { nodes, links, childrenOf: new Map() } as GraphData;
    };
    const data = mk('other');
    const cm = detectCommunities(data);
    expect(cm.communityOf.get('a0')).not.toBe(cm.communityOf.get('b0'));

    const bridgeLength = () => {
      const engine = new ForceEngine(data, cm);
      for (let i = 0; i < 400; i++) engine.tick();
      const a = engine.positions.get('a0')!;
      const b = engine.positions.get('b0')!;
      return Math.hypot(a.x - b.x, a.y - b.y);
    };
    const saved = TUNING.crossCommunityLink;
    try {
      TUNING.crossCommunityLink = 1;
      const fullStrength = bridgeLength();
      TUNING.crossCommunityLink = 0.08;
      const weakened = bridgeLength();
      expect(weakened).toBeGreaterThan(fullStrength);
    } finally {
      TUNING.crossCommunityLink = saved;
    }
  });
});
