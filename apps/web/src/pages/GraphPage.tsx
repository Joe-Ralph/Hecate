import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useWorkspaceStore } from '../store/workspaceStore';
import { AppLoader } from '@hecate/ui';
import { ChevronDown, ChevronRight, Crosshair, Database, Maximize2, RotateCcw, Search } from 'lucide-react';
import { buildGraphData, neighborhood, GraphData, GraphNode } from '../components/graph/layout';
import { detectCommunities, CommunityMap } from '../components/graph/communities';
import { ForceEngine } from '../components/graph/physics';
import { forgetLayout, recallLayout, rememberLayout, structureHash } from '../components/graph/layoutStore';
import { drawGraph, RenderState, Transform } from '../components/graph/renderer';

/** Supertag → CSS variable for its node colour. The canvas and the legend both read this. */
const GRAPH_TAG_VARS: Record<string, string> = {
  task: '--graph-task',
  habit: '--graph-task',
  book: '--graph-book',
  goal: '--graph-book',
  person: '--graph-person',
  project: '--graph-project',
  meeting: '--graph-meeting',
  idea: '--graph-idea',
};

export const GraphPage: React.FC = () => {
  const store = useWorkspaceStore();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [data, setData] = useState<GraphData | null>(null);
  const [transform, setTransform] = useState<Transform>({ x: 0, y: 0, k: 1 });
  /** A running camera glide; any pan or zoom by the person stops it. */
  const cameraRaf = useRef(0);
  const [hovered, setHovered] = useState<{ node: GraphNode; x: number; y: number } | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focusMode, setFocusMode] = useState(false);
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [sampleState, setSampleState] = useState<'idle' | 'loading' | 'done'>('idle');
  const [sampleXLState, setSampleXLState] = useState<'idle' | 'loading' | 'done'>('idle');
  const [samplesOpen, setSamplesOpen] = useState(false);
  const samplesRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!samplesOpen) return;
    const close = (e: MouseEvent) => {
      if (samplesRef.current && !samplesRef.current.contains(e.target as Node)) setSamplesOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setSamplesOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', onKey);
    };
  }, [samplesOpen]);
  const [reinitCount, setReinitCount] = useState(0);
  const [initializing, setInitializing] = useState(true);

  const engineRef = useRef<ForceEngine | null>(null);
  const communitiesRef = useRef<CommunityMap | null>(null);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    moved: boolean;
    nodeId: string | null;
  } | null>(null);
  const stardustRef = useRef<RenderState['stardust']>([]);
  // The animation loop outlives renders, so it reaches the current draw
  // function through a ref instead of capturing a stale one.
  const drawRef = useRef<() => void>(() => {});
  // structureHash of the graph currently shown; null until the first load
  const hashRef = useRef<string | null>(null);
  // Set by REINITIALIZE: the next load ignores and replaces the saved layout
  const discardSavedRef = useRef(false);
  const loopRef = useRef<{ raf: number; running: boolean; fitWhenSettled: boolean }>({
    raf: 0,
    running: false,
    fitWhenSettled: false,
  });

  // Decorative star dust, generated once (not data)
  useEffect(() => {
    let seed = 987654321;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    stardustRef.current = Array.from({ length: 160 }, () => ({
      x: (rand() - 0.5) * 4000,
      y: (rand() - 0.5) * 4000,
      r: rand() * 1.1 + 0.3,
      alpha: rand() * 0.16 + 0.03,
    }));
  }, []);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    const engine = engineRef.current;
    const communities = communitiesRef.current;
    if (!canvas || !container || !engine || !communities || !data) return;

    const dpr = window.devicePixelRatio || 1;
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const css = getComputedStyle(document.documentElement);
    const cssVar = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
    drawGraph(ctx, {
      data,
      positions: engine.positions,
      communities,
      transform,
      hoveredId: hovered?.node.id || null,
      selectedId,
      focusSet: focusMode && selectedId && data ? neighborhood(data, selectedId, 2) : null,
      pinned: engine.pinnedIds(),
      activeTag,
      searchMatches: search.trim()
        ? new Set(
            data.nodes
              .filter((n) => n.title.toLowerCase().includes(search.trim().toLowerCase()))
              .map((n) => n.id)
          )
        : new Set(),
      stardust: stardustRef.current,
      width: w,
      height: h,
      accent: cssVar('--accent', '#f0a23b'),
      textColor: cssVar('--text-secondary', '#cfccc5'),
      palette: {
        background: cssVar('--graph-bg', '#0f1110'),
        edge: cssVar('--graph-edge', '#8c8981'),
        defaultNode: cssVar('--graph-node', '#8c8981'),
        day: cssVar('--graph-day', '#f0a23b'),
        ring: cssVar('--graph-ring', 'transparent'),
        tags: Object.fromEntries(
          Object.entries(GRAPH_TAG_VARS).map(([tag, v]) => [tag, cssVar(v, '#8c8981')])
        ),
      },
    });
  }, [data, transform, hovered, selectedId, focusMode, activeTag, search]);
  drawRef.current = draw;

  /**
   * Zoom around a screen point. Wheel and pinch listeners are attached
   * natively (not through React) so they can be non-passive: that is what
   * lets preventDefault stop a trackpad pinch from zooming the whole page.
   */
  const zoomAt = useCallback((clientX: number, clientY: number, factor: number) => {
    const canvas = canvasRef.current;
    if (!canvas || !Number.isFinite(factor) || factor <= 0) return;
    const rect = canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    cancelAnimationFrame(cameraRaf.current);
    setTransform((t) => {
      const k = Math.min(6, Math.max(0.1, t.k * factor));
      const scale = k / t.k;
      return { k, x: mx - (mx - t.x) * scale, y: my - (my - t.y) * scale };
    });
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    // Mouse wheel and two-finger scroll zoom; a trackpad pinch arrives as
    // ctrl+wheel (Chrome, Edge, Firefox) with small deltas, so it gets a
    // stronger factor to feel the same.
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      const factor = Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.0012));
      zoomAt(e.clientX, e.clientY, factor);
    };
    // Safari and the macOS desktop app (WebKit) report pinch as gesture events
    let lastScale = 1;
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      lastScale = 1;
    };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      const g = e as Event & { scale: number; clientX?: number; clientY?: number };
      const rect = el.getBoundingClientRect();
      const x = g.clientX ?? rect.left + rect.width / 2;
      const y = g.clientY ?? rect.top + rect.height / 2;
      zoomAt(x, y, g.scale / lastScale);
      lastScale = g.scale;
    };
    const onGestureEnd = (e: Event) => e.preventDefault();
    const opts = { passive: false } as AddEventListenerOptions;
    el.addEventListener('wheel', onWheel, opts);
    el.addEventListener('gesturestart', onGestureStart, opts);
    el.addEventListener('gesturechange', onGestureChange, opts);
    el.addEventListener('gestureend', onGestureEnd, opts);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', onGestureStart);
      el.removeEventListener('gesturechange', onGestureChange);
      el.removeEventListener('gestureend', onGestureEnd);
    };
  }, [zoomAt]);

  // Repaint the canvas when the light/dark theme is switched
  useEffect(() => {
    const obs = new MutationObserver(() => drawRef.current?.());
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style'] });
    return () => obs.disconnect();
  }, []);

  /**
   * Stores the current positions and pins so the next visit starts from them.
   * A layout saved while still moving is stored without its structure hash, so
   * the next visit finishes relaxing it instead of treating it as settled.
   */
  const saveLayout = useCallback((settled = !loopRef.current.running) => {
    const engine = engineRef.current;
    const db = useWorkspaceStore.getState().db;
    if (!engine || !db || !hashRef.current) return;
    rememberLayout(db.adapter, {
      hash: settled ? hashRef.current : '',
      positions: new Map(engine.positions),
      pinned: engine.pinnedIds(),
    }).catch((err) => console.warn('Failed to save graph layout:', err));
  }, []);

  /** Runs the simulation until it settles. Safe to call while already running. */
  const wake = useCallback(() => {
    const loop = loopRef.current;
    if (loop.running) return;
    loop.running = true;
    const frame = () => {
      const engine = engineRef.current;
      if (!engine) {
        loop.running = false;
        return;
      }
      // Several ticks per frame: settles ~4x faster at the same frame rate
      let hot = true;
      for (let i = 0; i < 4 && hot; i++) hot = engine.tick();
      drawRef.current();
      if (hot) {
        loop.raf = requestAnimationFrame(frame);
      } else {
        loop.running = false;
        saveLayout(true);
        if (loop.fitWhenSettled) {
          loop.fitWhenSettled = false;
          fitToView();
        }
      }
    };
    loop.raf = requestAnimationFrame(frame);
  }, []);

  // Assemble graph data, then run the simulation live until it settles
  useEffect(() => {
    if (!store.db) return;
    let cancelled = false;
    let raf = 0;
    let loaded = false;
    let warming = false;
    setInitializing(true);

    const adapter = store.db.adapter;
    const discardSaved = discardSavedRef.current;
    discardSavedRef.current = false;
    const savedLayout = discardSaved ? forgetLayout(adapter).then(() => null) : recallLayout(adapter);

    Promise.all([buildGraphData(store.db), savedLayout]).then(([d, saved]) => {
      if (cancelled) return;
      setData(d);

      const communities = detectCommunities(d);
      communitiesRef.current = communities;
      const engine = new ForceEngine(d, communities, saved || undefined);
      engineRef.current = engine;
      loaded = true;
      const hash = structureHash(d);
      hashRef.current = hash;

      const seeded = engine.unseededCount < d.nodes.length;
      if (seeded) {
        // A previous layout exists: start from it, never from chaos.
        // Same nodes and links → already settled; otherwise relax gently so
        // new nodes find their place while the rest barely moves.
        const unchanged = saved?.hash === hash;
        engine.setAlpha(unchanged ? 0 : 0.3);
        fitToView();
        setInitializing(false);
        if (unchanged) {
          raf = requestAnimationFrame(() => drawRef.current());
        } else {
          wake();
        }
        return;
      }

      // No usable layout: chaos → stable from scratch.

      // Chunked warm-up: a few ticks per frame so the browser keeps painting
      // (no multi-second main-thread block on large graphs)
      let warmTicks = 0;
      warming = true;
      const warmup = () => {
        if (cancelled) return;
        for (let i = 0; i < 8 && warmTicks < 120; i++) {
          engine.tick();
          warmTicks++;
        }
        if (warmTicks < 120) {
          raf = requestAnimationFrame(warmup);
          return;
        }

        // Fit once bounds are near-final: no zoom-in-then-out jump
        warming = false;
        fitToView();
        setInitializing(false);
        loopRef.current.fitWhenSettled = true;
        wake();
      };
      raf = requestAnimationFrame(warmup);
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      cancelAnimationFrame(loopRef.current.raf);
      // Leaving the graph, or about to reload it after an edit: keep where things are
      if (loaded && !warming) saveLayout();
      loopRef.current.running = false;
      loopRef.current.fitWhenSettled = false;
    };
  }, [store.db, store.version, reinitCount]);

  // Redraw on interaction-state changes (no simulation restart)
  useEffect(() => {
    draw();
  }, [transform, hovered, selectedId, focusMode, activeTag, search, draw]);

  /**
   * Moves the camera to a target. Animated for the Fit button (orientation:
   * you see where you were and where you went), instant for the automatic fit
   * after loading and whenever the system asks for reduced motion.
   */
  const moveCamera = useCallback((target: Transform, animate: boolean) => {
    cancelAnimationFrame(cameraRaf.current);
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!animate || reduce) {
      setTransform(target);
      return;
    }
    let from: Transform | null = null;
    const start = performance.now();
    const DURATION = 320;
    const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / DURATION);
      const e = easeOut(p);
      setTransform((cur) => {
        if (!from) from = cur;
        return {
          k: from.k + (target.k - from.k) * e,
          x: from.x + (target.x - from.x) * e,
          y: from.y + (target.y - from.y) * e,
        };
      });
      if (p < 1) cameraRaf.current = requestAnimationFrame(step);
    };
    cameraRaf.current = requestAnimationFrame(step);
  }, []);
  useEffect(() => () => cancelAnimationFrame(cameraRaf.current), []);

  const fitToView = useCallback((animate = false) => {
    const engine = engineRef.current;
    const container = containerRef.current;
    if (!engine || !container) return;
    const { minX, maxX, minY, maxY } = engine.bounds();
    const w = container.clientWidth;
    const h = container.clientHeight;
    const bw = Math.max(1, maxX - minX);
    const bh = Math.max(1, maxY - minY);
    const k = Math.min(w / (bw + 120), h / (bh + 120), 1.2);
    moveCamera(
      {
        k,
        x: w / 2 - ((minX + maxX) / 2) * k,
        y: h / 2 - ((minY + maxY) / 2) * k,
      },
      animate
    );
  }, [moveCamera]);

  const findNodeAt = (clientX: number, clientY: number): GraphNode | null => {
    const canvas = canvasRef.current;
    const engine = engineRef.current;
    if (!canvas || !engine || !data) return null;
    const rect = canvas.getBoundingClientRect();
    const x = (clientX - rect.left - transform.x) / transform.k;
    const y = (clientY - rect.top - transform.y) / transform.k;
    let best: GraphNode | null = null;
    let bestDist = 12 / transform.k + 4;
    for (const n of data.nodes) {
      const p = engine.positions.get(n.id);
      if (!p) continue;
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < bestDist) {
        bestDist = d;
        best = n;
      }
    }
    return best;
  };

  const topTags = useMemo(() => {
    if (!data) return [];
    const counts = new Map<string, number>();
    for (const n of data.nodes) {
      for (const t of n.tagNames) counts.set(t, (counts.get(t) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);
  }, [data]);

  const zoomLabel = transform.k < 0.6 ? 'overview' : transform.k < 1.5 ? 'community' : 'detail';

  return (
    <div className="flex-1 min-w-0 h-full flex flex-col text-[var(--text-primary)] font-sans overflow-hidden">
      {/* Top bar, same shape as a panel header */}
      <div className="h-12 px-5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-4 shrink-0 select-none">
        <div className="flex items-center gap-2 text-[13px] min-w-0">
          <span className="text-[var(--text-muted)]">Workspace</span>
          <ChevronRight className="w-3.5 h-3.5 text-[var(--text-faint)] shrink-0" strokeWidth={2} />
          <span className="font-medium text-[var(--text-primary)]">Graph</span>
          <span className="text-[11px] font-mono text-[var(--text-muted)] ml-2 truncate">
            {data?.nodes.length || 0} notes · {data?.links.length || 0} links · {zoomLabel} view
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center bg-[var(--bg-track)] border border-[var(--border-subtle)] rounded-[8px] p-0.5">
            <button
              type="button"
              onClick={() => selectedId && setFocusMode(!focusMode)}
              disabled={!selectedId}
              aria-pressed={focusMode}
              title={selectedId ? 'Show only the selected note and its neighbours' : 'Select a note first'}
              className={`px-2.5 py-1 rounded-[6px] flex items-center gap-1.5 text-[12px] font-medium transition-colors cursor-pointer disabled:cursor-default disabled:opacity-40 ${
                focusMode
                  ? 'bg-[var(--bg-panel)] text-[var(--text-primary)] shadow-[0_0_0_1px_var(--border-subtle)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Crosshair className="w-3.5 h-3.5" strokeWidth={2} />
              <span className="hidden lg:inline">Focus</span>
            </button>
            <button
              type="button"
              onClick={() => fitToView(true)}
              title="Fit the whole graph in view"
              className="px-2.5 py-1 rounded-[6px] flex items-center gap-1.5 text-[12px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
            >
              <Maximize2 className="w-3.5 h-3.5" strokeWidth={2} />
              <span className="hidden lg:inline">Fit</span>
            </button>
            <button
              type="button"
              onClick={() => {
                discardSavedRef.current = true;
                setReinitCount((c) => c + 1);
              }}
              title="Discard the saved layout and all pins, then lay the graph out again from scratch"
              className="px-2.5 py-1 rounded-[6px] flex items-center gap-1.5 text-[12px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" strokeWidth={2} />
              <span className="hidden lg:inline">Reset layout</span>
            </button>
          </div>

          <div className="relative" ref={samplesRef}>
            <button
              type="button"
              onClick={() => setSamplesOpen((o) => !o)}
              aria-expanded={samplesOpen}
              title="Add demo notes to try the graph"
              className="h-8 px-2.5 rounded-[8px] flex items-center gap-1.5 text-[12px] font-medium border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
            >
              <Database className="w-3.5 h-3.5" strokeWidth={2} />
              <span className="hidden lg:inline">Samples</span>
              <ChevronDown className="w-3.5 h-3.5" strokeWidth={2} />
            </button>
            {samplesOpen && (
              <div className="absolute right-0 top-full mt-1.5 z-50 w-64 p-1.5 bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-[10px] shadow-[var(--shadow-float)]">
                <button
                  type="button"
                  disabled={sampleState !== 'idle'}
                  onClick={async () => {
                    setSampleState('loading');
                    await store.loadSampleGraphData();
                    setSampleState('done');
                    setSamplesOpen(false);
                  }}
                  className="w-full text-left px-2.5 py-2 rounded-[6px] hover:bg-[var(--bg-hover)] cursor-pointer disabled:cursor-default disabled:opacity-60"
                >
                  <span className="block text-[13px] text-[var(--text-primary)]">
                    {sampleState === 'idle' ? 'Add sample workspace' : sampleState === 'loading' ? 'Adding…' : 'Sample workspace added'}
                  </span>
                  <span className="block text-[12px] text-[var(--text-muted)]">About 350 notes. Delete “Sample Workspace” to remove it.</span>
                </button>
                <button
                  type="button"
                  disabled={sampleXLState !== 'idle'}
                  onClick={async () => {
                    setSampleXLState('loading');
                    await store.loadSampleGraphData('xl');
                    setSampleXLState('done');
                    setSamplesOpen(false);
                  }}
                  className="w-full text-left px-2.5 py-2 rounded-[6px] hover:bg-[var(--bg-hover)] cursor-pointer disabled:cursor-default disabled:opacity-60"
                >
                  <span className="block text-[13px] text-[var(--text-primary)]">
                    {sampleXLState === 'idle' ? 'Add large sample' : sampleXLState === 'loading' ? 'Adding…' : 'Large sample added'}
                  </span>
                  <span className="block text-[12px] text-[var(--text-muted)]">About 2,000 notes, to test speed. Delete “Sample Workspace XL” to remove it.</span>
                </button>
              </div>
            )}
          </div>

          <label className="relative block">
            <span className="sr-only">Search notes in the graph</span>
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-faint)] pointer-events-none" strokeWidth={2} />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Find a note"
              className="h-8 pl-8 pr-2.5 w-48 bg-[var(--bg-raised)] border border-[var(--border-subtle)] rounded-[8px] text-[13px] text-[var(--text-primary)] placeholder-[var(--text-faint)] focus:outline-none focus:border-[var(--accent)]"
            />
          </label>
        </div>
      </div>

      {/* Canvas */}
      <div ref={containerRef} className="relative flex-1 overflow-hidden">
        {initializing && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-[var(--graph-bg)]">
            <AppLoader mode="cursor" label="Preparing graph" />
          </div>
        )}
        <canvas
          ref={canvasRef}
          className="cursor-grab active:cursor-grabbing"
          onMouseDown={(e) => {
            const n = findNodeAt(e.clientX, e.clientY);
            dragRef.current = {
              startX: e.clientX,
              startY: e.clientY,
              moved: false,
              nodeId: n?.id || null,
            };
          }}
          onMouseMove={(e) => {
            const drag = dragRef.current;
            const engine = engineRef.current;
            if (drag) {
              const dx = e.clientX - drag.startX;
              const dy = e.clientY - drag.startY;
              if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
              if (!drag.moved) return;

              if (drag.nodeId && engine) {
                // Drag a node: pin it under the cursor and keep the simulation warm
                const rect = canvasRef.current!.getBoundingClientRect();
                const x = (e.clientX - rect.left - transform.x) / transform.k;
                const y = (e.clientY - rect.top - transform.y) / transform.k;
                engine.pin(drag.nodeId, x, y);
                engine.reheat(0.12);
                wake();
              } else {
                cancelAnimationFrame(cameraRaf.current);
                setTransform((t) => ({ ...t, x: t.x + e.movementX, y: t.y + e.movementY }));
              }
              return;
            }
            const n = findNodeAt(e.clientX, e.clientY);
            if (!n && !hovered) return;
            setHovered(n ? { node: n, x: e.clientX, y: e.clientY } : null);
          }}
          onMouseUp={(e) => {
            const drag = dragRef.current;
            dragRef.current = null;
            const engine = engineRef.current;
            if (drag?.nodeId && engine && drag.moved) {
              // The node stays pinned where it was dropped; neighbours relax around it
              engine.reheat(0.12);
              wake();
              saveLayout();
            }
            if (drag?.moved) return;
            const n = findNodeAt(e.clientX, e.clientY);
            if (n) {
              // Click selects and stays on the graph (so Focus can be used);
              // Ctrl/Cmd+click opens in a side panel, double-click opens.
              setSelectedId(n.id);
              if (e.metaKey || e.ctrlKey) store.openNode(n.id, true);
            } else {
              setSelectedId(null);
              setFocusMode(false);
            }
          }}
          onDoubleClick={(e) => {
            const n = findNodeAt(e.clientX, e.clientY);
            if (n) store.openNode(n.id);
          }}
          onContextMenu={(e) => {
            // Right-click releases a pinned node back to the simulation
            const engine = engineRef.current;
            const n = findNodeAt(e.clientX, e.clientY);
            if (!engine || !n || !engine.isPinned(n.id)) return;
            e.preventDefault();
            engine.unpin(n.id);
            engine.reheat(0.12);
            wake();
            saveLayout();
          }}
          onMouseLeave={() => {
            setHovered(null);
            if (dragRef.current?.nodeId && dragRef.current.moved) saveLayout();
            dragRef.current = null;
          }}
        />

        {/* Hover preview card */}
        {hovered && (
          <div
            className="absolute z-40 pointer-events-none w-64 p-3 bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-[10px] shadow-[var(--shadow-float)]"
            style={{
              left: Math.min(
                hovered.x - (containerRef.current?.getBoundingClientRect().left || 0) + 14,
                (containerRef.current?.clientWidth || 800) - 270
              ),
              top: hovered.y - (containerRef.current?.getBoundingClientRect().top || 0) + 14,
            }}
          >
            <div className="text-[11px] font-mono text-[var(--text-muted)] border-b border-[var(--border-subtle)] pb-1 mb-1.5">
              {hovered.node.kind}
            </div>
            <div className="text-[14px] font-medium text-[var(--text-primary)] leading-snug">
              {hovered.node.title}
            </div>
            {hovered.node.tagNames.length > 0 && (
              <div className="flex flex-wrap gap-1 mt-2">
                {hovered.node.tagNames.map((t) => (
                  <span
                    key={t}
                    className="text-[12px] font-semibold px-1.5 h-[20px] inline-flex items-center rounded-[4px] bg-[var(--bg-accent-soft)] text-[var(--accent)]"
                  >
                    #{t}
                  </span>
                ))}
              </div>
            )}
            <div className="text-[12px] text-[var(--text-muted)] mt-2">
              {hovered.node.degree} links · double-click to open
            </div>
          </div>
        )}

        {/* Legend / filter chips */}
        <div className="absolute left-4 bottom-4 px-3 py-2.5 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-[10px] shadow-[var(--shadow-float)] select-none">
          <div className="flex items-center space-x-3">
            {topTags.map(([name, count]) => (
              <button
                key={name}
                type="button"
                onClick={() => {
                  setActiveTag(activeTag === name ? null : name);
                }}
                className={`flex items-center space-x-1.5 text-[12px] cursor-pointer transition-opacity ${
                  activeTag && activeTag !== name ? 'opacity-40' : ''
                }`}
              >
                <span
                  className="shrink-0 w-2.5 h-2.5 rounded-full"
                  style={{
                    backgroundColor: GRAPH_TAG_VARS[name] ? `var(${GRAPH_TAG_VARS[name]})` : 'var(--graph-node)',
                  }}
                />
                <span className="text-[var(--text-secondary)]">
                  #{name} <span className="text-[var(--text-faint)]">{count}</span>
                </span>
              </button>
            ))}
            <span className="flex items-center space-x-1.5 text-[12px]">
              <span className="shrink-0 w-2.5 h-2.5 rounded-full" style={{ backgroundColor: 'var(--graph-node)' }} />
              <span className="text-[var(--text-secondary)]">other</span>
            </span>
          </div>
          <div className="text-[11px] text-[var(--text-muted)] mt-1.5">
            Click a tag to show only its notes. Groups come from how notes link.
          </div>
        </div>

        <div className="absolute right-4 bottom-4 px-2.5 py-1.5 rounded-[6px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px] font-mono text-[var(--text-muted)] select-none hidden xl:block">
          drag to pan · scroll to zoom · drag a note to pin · right-click unpins · double-click opens
        </div>
      </div>
    </div>
  );
};
