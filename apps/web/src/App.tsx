import React, { useState, useEffect, useRef } from 'react';
import { nodeLabel } from './lib/dayLabel';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { displayText } from '@hecate/core';
import { loadReferencedTitles } from './store/titles';
import { useWorkspaceStore } from './store/workspaceStore';
import { connectDesktop, isDesktop } from './platform/desktop';
import { Sidebar } from './components/Sidebar';
import { Panel } from './components/Panel';
import { HomePage } from './pages/HomePage';
import { LibraryPage } from './pages/LibraryPage';
import { CalendarPage } from './pages/CalendarPage';
import { GraphPage } from './pages/GraphPage';
import { ReflectionsPage } from './pages/ReflectionsPage';
import { TrashPage } from './pages/TrashPage';
import { SettingsPage } from './pages/SettingsPage';
import {
  Omnibar,
  OmnibarItem,
  ShortcutsModal,
  UpNextPanel,
  UP_NEXT_DEFAULT_WIDTH,
  clampUpNextWidth,
  StatusBar,
  AppLoader,
} from '@hecate/ui';
import { NodePickerModal } from './components/NodePickerModal';
import { TagPickerModal } from './components/TagPickerModal';
import { SupertagModal } from './components/SupertagModal';
import { FieldPickerModal } from './components/FieldPickerModal';
import { OnboardingTour } from './components/OnboardingTour';
import { generateKeyBetween, BUILTIN_COMMANDS, CommandRecord, SettingsMap } from '@hecate/core';
import { Moon, Sun } from 'lucide-react';

type NavId = 'home' | 'panels' | 'library' | 'calendar' | 'graph' | 'reflections' | 'trash' | 'settings';

// Hash-based routes so browser Back/Forward navigates inside the app
const NAV_HASHES: Record<NavId, string> = {
  home: '#/today',
  panels: '#/panels',
  library: '#/library',
  calendar: '#/calendar',
  graph: '#/graph',
  reflections: '#/reflections',
  trash: '#/trash',
  settings: '#/settings',
};

function navFromHash(hash: string): NavId | null {
  const entry = (Object.entries(NAV_HASHES) as [NavId, string][]).find(([, h]) => h === hash);
  return entry ? entry[0] : null;
}

export const App: React.FC = () => {
  const store = useWorkspaceStore();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  // Up next panel: folded or open, and its width, kept between visits
  const [coachRailCollapsed, setCoachRailCollapsed] = useState(() => localStorage.getItem('hecate.upNext.folded') === '1');
  const [upNextWidth, setUpNextWidth] = useState(() => {
    const saved = Number(localStorage.getItem('hecate.upNext.width'));
    return saved ? clampUpNextWidth(saved) : UP_NEXT_DEFAULT_WIDTH;
  });
  useEffect(() => {
    localStorage.setItem('hecate.upNext.folded', coachRailCollapsed ? '1' : '0');
  }, [coachRailCollapsed]);
  useEffect(() => {
    localStorage.setItem('hecate.upNext.width', String(upNextWidth));
  }, [upNextWidth]);
  const activeNav = store.activeNav;
  const setActiveNav = store.setActiveNav;

  // Active pickers & modals
  const [nodePickerTargetId, setNodePickerTargetId] = useState<string | null>(null);
  const [tagPickerTargetId, setTagPickerTargetId] = useState<string | null>(null);
  const [fieldPickerTargetId, setFieldPickerTargetId] = useState<string | null>(null);
  // Closing the field list without picking runs this, so a typed ">" comes back as text
  const fieldPickerDismissRef = useRef<(() => void) | undefined>(undefined);
  const openFieldPicker = (nid: string, onDismiss?: () => void) => {
    fieldPickerDismissRef.current = onDismiss;
    setFieldPickerTargetId(nid);
  };
  const [customCommands, setCustomCommands] = useState<CommandRecord[]>([]);
  const [focusedNodeTagIds, setFocusedNodeTagIds] = useState<string[]>([]);
  const [supertagModalConfig, setSupertagModalConfig] = useState<{
    isOpen: boolean;
    tagId?: string | null;
    initialName?: string;
  }>({ isOpen: false });

  // Active timer pill state
  const [activeTimerLabel, setActiveTimerLabel] = useState<string | null>(null);

  // Initialize workspace
  useEffect(() => {
    store.init();
  }, []);

  // Desktop shell: quick-capture text and hecate://node/<id> links
  useEffect(() => {
    if (!store.isInitialized || !isDesktop()) return;
    let disposed = false;
    let disconnect: (() => void) | undefined;
    connectDesktop({
      onQuickCapture: (text) => useWorkspaceStore.getState().captureToToday(text),
      onOpenNode: async (nodeId) => {
        const ws = useWorkspaceStore.getState();
        if (await ws.db?.nodes.getById(nodeId)) ws.openNode(nodeId);
      },
    }).then((fn) => {
      if (disposed) fn();
      else disconnect = fn;
    });
    return () => {
      disposed = true;
      disconnect?.();
    };
  }, [store.isInitialized]);

  // URL -> nav: honor the hash on load, and follow browser Back/Forward
  useEffect(() => {
    const initial = navFromHash(window.location.hash);
    if (initial) {
      store.setActiveNav(initial);
    } else {
      window.history.replaceState(null, '', NAV_HASHES.home);
    }

    const onPopState = () => {
      store.setActiveNav(navFromHash(window.location.hash) || 'home');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Nav -> URL: every in-app navigation gets its own history entry
  const lastNavRef = useRef(store.activeNav);
  useEffect(() => {
    if (lastNavRef.current === activeNav) return; // initial mount / no change
    lastNavRef.current = activeNav;
    const target = NAV_HASHES[activeNav as NavId] || NAV_HASHES.home;
    if (window.location.hash !== target) {
      window.history.pushState(null, '', target);
    }
  }, [activeNav]);

  // Keep a copy of the settings the shell itself needs
  const [appSettings, setAppSettings] = useState<SettingsMap>({});
  useEffect(() => {
    if (store.db) {
      store.db.settings.getSettings().then((s) => {
        setAppSettings(s);
      });
    }
  }, [store.db, store.version]);

  // Daily coach notification at the user-set time
  useEffect(() => {
    const time = appSettings.coachNotificationTime ?? appSettings.aiNotificationTime;
    if (!time) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;

    const schedule = () => {
      const [h, m] = time.split(':').map(Number);
      const next = new Date();
      next.setHours(h, m, 0, 0);
      if (next.getTime() <= Date.now()) next.setDate(next.getDate() + 1);
      timer = setTimeout(async () => {
        if (cancelled) return;
        if ('Notification' in window) {
          if (Notification.permission === 'default') {
            await Notification.requestPermission();
          }
          if (Notification.permission === 'granted') {
            new Notification('Hecate', {
              body: 'Your daily mini-tasks are ready. Take a small step today.',
            });
          }
        }
        useWorkspaceStore.getState().refreshReflections();
        schedule();
      }, next.getTime() - Date.now());
    };
    schedule();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [appSettings.coachNotificationTime, appSettings.aiNotificationTime]);
  useEffect(() => {
    const theme = appSettings.theme || 'light';
    const resolved =
      theme === 'system'
        ? window.matchMedia('(prefers-color-scheme: light)').matches
          ? 'light'
          : 'dark'
        : theme;
    document.documentElement.dataset.theme = resolved;
    if (appSettings.accentColor) {
      document.documentElement.style.setProperty('--accent', appSettings.accentColor);
    } else {
      document.documentElement.style.removeProperty('--accent');
    }
    const root = document.getElementById('root');
    if (root) {
      root.style.zoom = appSettings.fontSize ? String(appSettings.fontSize / 16) : '';
    }
  }, [appSettings]);

  // Custom node commands (REQ-6.2)
  useEffect(() => {
    if (!store.db) return;
    store.db.adapter.query<any>('SELECT * FROM command ORDER BY name ASC').then((rows) =>
      setCustomCommands(
        rows.map((r) => ({ ...r, steps: typeof r.steps === 'string' ? JSON.parse(r.steps) : r.steps }))
      )
    );
  }, [store.db, store.version]);

  // Tags of the focused node, for tag-scoped command visibility
  useEffect(() => {
    if (!store.db || !store.focusedNodeId) {
      setFocusedNodeTagIds([]);
      return;
    }
    store.db.tags.getTagsForNode(store.focusedNodeId).then((t) => {
      setFocusedNodeTagIds(t.map((x) => x.id));
    });
  }, [store.db, store.focusedNodeId, store.version]);

  // Omnibar full-text search state (hooks must live above the early returns)
  const [nodeSearchItems, setNodeSearchItems] = useState<OmnibarItem[]>([]);
  const [omnibarTags, setOmnibarTags] = useState<Array<{ id: string; name: string }>>([]);
  const [searchTagFilter, setSearchTagFilter] = useState<string | null>(null);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastOmnibarQueryRef = useRef('');

  useEffect(() => {
    if (!store.db) return;
    const db = store.db;
    // Tags in use first, so the filter row never hides the one you use most
    Promise.all([
      db.tags.getAllTags(),
      db.adapter.query<{ tag_def_id: string; c: number }>(
        `SELECT nt.tag_def_id, COUNT(*) AS c FROM node_tag nt
         JOIN node n ON n.id = nt.node_id WHERE n.deleted_at IS NULL GROUP BY nt.tag_def_id`
      ),
    ]).then(([tags, rows]) => {
      const counts = new Map(rows.map((r) => [r.tag_def_id, Number(r.c)]));
      tags.sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0) || a.content.localeCompare(b.content));
      setOmnibarTags(tags.map((t) => ({ id: t.id, name: t.content })));
    });
  }, [store.db, store.version]);

  const runNodeSearch = async (q: string, tagId: string | null) => {
    if (!store.db || !q.trim()) {
      setNodeSearchItems([]);
      return;
    }
    const results = await store.db.search.globalSearch(q, { tagId: tagId ?? undefined });
    // Say where each hit lives ("in Sun 20 Dec"), not its internal kind
    const parentIds = [...new Set(results.map((n) => n.parent_id).filter(Boolean))] as string[];
    const parents = parentIds.length
      ? await store.db.adapter.query<{ id: string; kind: string; content: string }>(
          `SELECT id, kind, content FROM node WHERE id IN (${parentIds.map(() => '?').join(',')})`,
          parentIds
        )
      : [];
    const parentById = new Map(parents.map((p) => [p.id, p]));
    const titles = await loadReferencedTitles(
      store.db.adapter as any,
      [...results.map((n) => n.content), ...parents.map((p) => p.content)]
    );
    const where = (parentId?: string | null) => {
      const p = parentId ? parentById.get(parentId) : undefined;
      if (!p) return undefined;
      const label = nodeLabel(p, displayText(p.content, (id) => titles.get(id)));
      return label ? `in ${label}` : undefined;
    };
    setNodeSearchItems(
      results.map((n) => ({
        id: `node-${n.id}`,
        group: 'NODES' as const,
        title: nodeLabel(n, displayText(n.content, (id) => titles.get(id))) || 'Untitled',
        subtitle: n.kind === 'day' ? 'Daily note' : where(n.parent_id),
        onSelect: () => store.openNode(n.id),
        onSelectSplit: () => store.openNode(n.id, true),
      }))
    );
  };

  const handleOmnibarSearch = (q: string) => {
    lastOmnibarQueryRef.current = q;
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    if (!q.trim() || !store.db) {
      setNodeSearchItems([]);
      return;
    }
    searchTimerRef.current = setTimeout(() => {
      runNodeSearch(q, searchTagFilter);
    }, 150);
  };

  // Global keyboard shortcuts (Section 4.3)
  useEffect(() => {
    let gKeySequence = false;
    let gKeyTimer: any = null;

    function handleKeyDown(e: KeyboardEvent) {
      const activeTag = document.activeElement?.tagName;
      const isInput =
        activeTag === 'INPUT' ||
        activeTag === 'TEXTAREA' ||
        (document.activeElement as HTMLElement)?.isContentEditable;

      // Cmd/Ctrl+K: Command palette
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        store.setOmnibarOpen(true);
        return;
      }

      // Cmd/Ctrl+\: Toggle sidebar
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key === '\\') {
        e.preventDefault();
        setSidebarCollapsed((prev) => !prev);
        return;
      }

      // Cmd/Ctrl+Shift+\: Toggle coach rail
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === '\\' || e.key === '|')) {
        e.preventDefault();
        setCoachRailCollapsed((prev) => !prev);
        return;
      }

      // Alt+T: Go to Today
      if (e.altKey && e.key.toLowerCase() === 't') {
        e.preventDefault();
        store.jumpToToday();
        setActiveNav('home');
        return;
      }

      // Alt+Left: Zoom out one level in the active panel
      if (e.altKey && e.key === 'ArrowLeft') {
        const ws = useWorkspaceStore.getState();
        if (ws.activeNav === 'panels') {
          e.preventDefault();
          ws.zoomOut(ws.activePanelIndex);
        }
        return;
      }

      // ?: Cheat sheet
      if (e.key === '?' && !isInput) {
        e.preventDefault();
        store.setShortcutsModalOpen(true);
        return;
      }

      // Undo / Redo
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        if (e.shiftKey) {
          e.preventDefault();
          store.redo();
        } else {
          e.preventDefault();
          store.undo();
        }
        return;
      }

      // G then L / R (Sequential navigation)
      if (!isInput && !e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.key.toLowerCase() === 'g') {
          gKeySequence = true;
          clearTimeout(gKeyTimer);
          gKeyTimer = setTimeout(() => {
            gKeySequence = false;
          }, 1000);
          return;
        }
        if (gKeySequence) {
          if (e.key.toLowerCase() === 'l') {
            e.preventDefault();
            setActiveNav('library');
            gKeySequence = false;
          } else if (e.key.toLowerCase() === 'c') {
            e.preventDefault();
            setActiveNav('calendar');
            gKeySequence = false;
          } else if (e.key.toLowerCase() === 'g') {
            e.preventDefault();
            setActiveNav('graph');
            gKeySequence = false;
          } else if (e.key.toLowerCase() === 'r') {
            e.preventDefault();
            setActiveNav('reflections');
            gKeySequence = false;
          }
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      clearTimeout(gKeyTimer);
    };
  }, []);

  if (store.initError) {
    return (
      <div className="w-screen h-screen flex flex-col items-center justify-center bg-[var(--bg-app)] text-[var(--text-primary)] font-sans p-6 select-none">
        <div className="w-full max-w-md bg-[var(--bg-surface)] border border-[var(--red)] rounded-[10px] p-6 text-center shadow-2xl">
          <div className="text-[12px] font-semibold text-[var(--red)] mb-2">
            Storage Initialization Error
          </div>
          <div className="text-[15px] text-[var(--text-primary)] font-semibold mb-3">
            Failed to initialize SQLite storage engine
          </div>
          <div className="text-[12px] font-mono text-[var(--text-muted)] bg-[var(--bg-raised)] p-3 rounded-[6px] border border-[var(--border-subtle)] mb-4 text-left overflow-auto max-h-32 select-text">
            {store.initError}
          </div>
          <button
            type="button"
            onClick={() => store.init()}
            className="h-9 px-4 bg-[var(--accent)] text-[var(--bg-app)] text-[13px] font-medium rounded-[8px] hover:bg-[var(--accent-hover)] cursor-pointer"
          >
            Retry Initialization
          </button>
        </div>
      </div>
    );
  }

  if (!store.isInitialized) {
    return (
      <div className="w-screen h-screen flex flex-col items-center justify-center bg-[var(--bg-app)] text-[var(--text-primary)] font-sans">
        <div className="w-64 text-center space-y-3">
          <div className="text-[12px] font-semibold text-[var(--accent)]">
            Hecate Outliner
          </div>
          <AppLoader mode="cursor" label="INITIALIZING STORAGE" />
        </div>
      </div>
    );
  }

  // Omnibar Items
  const omnibarItems: OmnibarItem[] = [
    // Node commands on the focused node (REQ-6.2)
    ...(store.focusedNodeId
      ? [
          ...BUILTIN_COMMANDS.map((c) => ({
            id: `builtin-${c.id}`,
            group: 'COMMANDS' as const,
            title: c.name,
            subtitle: c.description,
            onSelect: () => store.runBuiltinCommand(store.focusedNodeId!, c.id),
          })),
          ...customCommands
            .filter((cc) => !cc.scope || focusedNodeTagIds.includes(cc.scope))
            .map((cc) => ({
              id: `custom-${cc.id}`,
              group: 'COMMANDS' as const,
              title: cc.name,
              subtitle: cc.description || 'Custom command',
              onSelect: () => store.runCustomCommand(store.focusedNodeId!, cc),
            })),
        ]
      : []),
    {
      id: 'cmd-today',
      group: 'NAVIGATION',
      title: "Today's Daily Note",
      shortcut: '⌥T',
      onSelect: () => {
        store.jumpToToday();
        setActiveNav('home');
      },
    },
    {
      id: 'cmd-coach',
      group: 'COMMANDS',
      title: 'Refresh coach',
      subtitle: 'Re-reads your notes and updates today\'s cards',
      shortcut: '⌘R',
      onSelect: () => store.refreshReflections(),
    },
    {
      id: 'cmd-library',
      group: 'NAVIGATION',
      title: 'Open Library',
      shortcut: 'G then L',
      onSelect: () => setActiveNav('library'),
    },
    {
      id: 'cmd-calendar',
      group: 'NAVIGATION',
      title: 'Open Calendar',
      shortcut: 'G then C',
      onSelect: () => setActiveNav('calendar'),
    },
    {
      id: 'cmd-graph',
      group: 'NAVIGATION',
      title: 'Open Graph',
      shortcut: 'G then G',
      onSelect: () => setActiveNav('graph'),
    },
    {
      id: 'cmd-reflections',
      group: 'NAVIGATION',
      title: 'Open Reflections',
      shortcut: 'G then R',
      onSelect: () => setActiveNav('reflections'),
    },
    {
      id: 'cmd-create-search',
      group: 'COMMANDS',
      title: 'Create live search',
      subtitle: 'A saved query that updates as your workspace changes',
      onSelect: () => {
        store.createSearchNode();
      },
    },
    {
      id: 'cmd-shortcuts',
      group: 'COMMANDS',
      title: 'Keyboard Shortcuts Cheat Sheet',
      shortcut: '?',
      onSelect: () => store.setShortcutsModalOpen(true),
    },
  ];

  const isDarkTheme =
    appSettings.theme === 'dark' ||
    (appSettings.theme === 'system' &&
      typeof window !== 'undefined' &&
      !window.matchMedia('(prefers-color-scheme: light)').matches);

  return (
    <MotionConfig reducedMotion="user">
    <div className="flex h-screen w-screen overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)] select-none font-sans">
      {/* Column 1: Sidebar (232px / 56px) */}
      <Sidebar
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed(!sidebarCollapsed)}
        activeNav={activeNav}
        onSelectNav={(nav) => {
          if (nav === 'today') {
            setActiveNav('home');
            store.jumpToToday();
          } else {
            setActiveNav(nav as any);
          }
        }}
      />

      {/* Work column: command bar, panels, suggestion queue, status bar */}
      <div className="flex-1 min-w-0 h-full flex flex-col bg-[var(--bg-app)] overflow-hidden pt-2.5 pr-2.5 gap-2.5">
        <div className="shrink-0 flex justify-center relative">
          <button
            type="button"
            onClick={() => {
              const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
              document.documentElement.dataset.theme = next;
              store.db?.settings.updateSettings({ theme: next }).then((s) => setAppSettings(s));
            }}
            aria-label={isDarkTheme ? 'Switch to the light theme' : 'Switch to the dark theme'}
            title="Switch between light and dark"
            className="absolute right-0 top-0 w-9 h-9 rounded-[8px] flex items-center justify-center bg-[var(--bg-raised)] border border-[var(--border-strong)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--border-accent)] cursor-pointer transition-colors"
          >
            {isDarkTheme ? (
              <Sun className="w-4 h-4" strokeWidth={2} />
            ) : (
              <Moon className="w-4 h-4" strokeWidth={2} />
            )}
          </button>
          <button
            type="button"
            onClick={() => store.setOmnibarOpen(true)}
            className="w-full max-w-[520px] h-9 px-3 flex items-center gap-2.5 bg-[var(--bg-raised)] border border-[var(--border-strong)] hover:border-[var(--border-accent)] rounded-[8px] text-[var(--text-muted)] hover:text-[var(--text-primary)] text-[13px] cursor-pointer transition-colors"
          >
            <span className="font-mono text-[var(--accent)]" aria-hidden="true">&gt;</span>
            <span className="truncate">Search, jump to a note or run a command</span>
            <kbd className="ml-auto font-mono text-[11px] text-[var(--text-faint)]">Ctrl K</kbd>
          </button>
        </div>

        {/* Panels: Today and any notes opened beside it, with Up next on the right */}
        <div className="flex-1 min-h-0 flex gap-2.5">
        <main
          className={`flex-1 min-w-0 min-h-0 flex overflow-hidden select-text ${
            activeNav === 'panels'
              ? ''
              : 'bg-[var(--bg-panel)] rounded-[10px] border border-[var(--border-subtle)]'
          }`}
        >
          {activeNav === 'home' && (
            <HomePage
              onOpenNodePicker={(nid) => setNodePickerTargetId(nid)}
              onOpenTagPicker={(nid) => setTagPickerTargetId(nid)}
              onOpenFieldPicker={openFieldPicker}
              onEditSupertag={(tid) => setSupertagModalConfig({ isOpen: true, tagId: tid })}
            />
          )}

          {activeNav === 'panels' && (
            <div className="flex-1 flex overflow-hidden gap-2.5">
              <AnimatePresence initial={false}>
              {store.activePanels.map((panel, idx) => (
                <motion.div
                  key={panel.id}
                  className="flex-1 min-w-0 h-full flex"
                  initial={{ opacity: 0, x: 8 }}
                  animate={{ opacity: 1, x: 0, transition: { duration: 0.18, ease: [0.23, 1, 0.32, 1] } }}
                  exit={{ opacity: 0, transition: { duration: 0.12, ease: [0.23, 1, 0.32, 1] } }}
                >
                <Panel
                  panel={panel}
                  panelIndex={idx}
                  totalPanels={store.activePanels.length}
                  onOpenNodePicker={(nid) => setNodePickerTargetId(nid)}
                  onOpenTagPicker={(nid) => setTagPickerTargetId(nid)}
                  onOpenFieldPicker={openFieldPicker}
                  onEditSupertag={(tid) => setSupertagModalConfig({ isOpen: true, tagId: tid })}
                  onClosePanel={(i) => store.closePanel(i)}
                  onOpenMovePicker={() => store.requestMoveNodes([...store.selectedNodeIds])}
                />
                </motion.div>
              ))}
              </AnimatePresence>
            </div>
          )}

          {activeNav === 'library' && (
            <LibraryPage
              onOpenNodePicker={(nid) => setNodePickerTargetId(nid)}
              onOpenTagPicker={(nid) => setTagPickerTargetId(nid)}
              onOpenFieldPicker={openFieldPicker}
            />
          )}
          {activeNav === 'calendar' && <CalendarPage />}
          {activeNav === 'graph' && <GraphPage />}
          {activeNav === 'reflections' && <ReflectionsPage />}
          {activeNav === 'trash' && <TrashPage />}
          {activeNav === 'settings' && <SettingsPage />}
        </main>

        <UpNextPanel
          collapsed={coachRailCollapsed}
          onToggleCollapse={() => setCoachRailCollapsed(!coachRailCollapsed)}
          width={upNextWidth}
          onWidthChange={setUpNextWidth}
          isRefreshing={store.isCoachRefreshing}
          onRefreshCoach={() => store.refreshReflections()}
          reflections={store.todayReflections}
          onActReflection={(id, action) => store.actReflection(id, action)}
          onUndoReflection={() => store.undoReflection()}
          onOpenSourceNode={(nodeId, side) => store.openNode(nodeId, side)}
          sourceNodeTitles={store.sourceNodeTitles}
          onOpenReflections={() => setActiveNav('reflections')}
        />
        </div>

        {/* 3.11 Status Bar */}
        <StatusBar
          saveStatus="saved"
          onRetrySave={() => {}}
          onOpenDataSettings={() => setActiveNav('settings')}
          onOpenCoachSettings={() => setActiveNav('settings')}
          activeTimerLabel={activeTimerLabel}
        />
      </div>

      {/* Global Modals */}
      <Omnibar
        isOpen={store.omnibarOpen}
        onClose={() => store.setOmnibarOpen(false)}
        items={[...nodeSearchItems, ...omnibarItems]}
        onSearchChange={handleOmnibarSearch}
        filterChips={omnibarTags.slice(0, 8).map((t) => ({
          id: t.id,
          label: t.name,
          active: searchTagFilter === t.id,
          onToggle: () => {
            const next = searchTagFilter === t.id ? null : t.id;
            setSearchTagFilter(next);
            runNodeSearch(lastOmnibarQueryRef.current, next);
          },
        }))}
      />

      <ShortcutsModal
        isOpen={store.shortcutsModalOpen}
        onClose={() => store.setShortcutsModalOpen(false)}
      />

      <NodePickerModal
        isOpen={Boolean(nodePickerTargetId)}
        onClose={() => setNodePickerTargetId(null)}
        onSelectNode={(targetId) => {
          if (nodePickerTargetId && store.db) {
            store.db.nodes.getById(nodePickerTargetId).then((node) => {
              if (node) {
                const updated = `${node.content}[[node:${targetId}]]`;
                store.updateNodeContent(node.id, updated);
              }
            });
          }
        }}
      />

      {/* Move destination picker (multi-selection & Move to… command) */}
      <NodePickerModal
        isOpen={Boolean(store.moveRequestNodeIds)}
        onClose={() => store.cancelMove()}
        onSelectNode={async (targetId) => {
          const ids = store.moveRequestNodeIds || [];
          for (const id of ids) {
            if (id === targetId || !store.db) continue;
            const kids = await store.db.nodes.getChildren(targetId);
            const lastPos = kids.length > 0 ? kids[kids.length - 1].position : null;
            await store.moveNodeTo(id, targetId, generateKeyBetween(lastPos, null));
          }
          store.cancelMove();
          store.clearSelection();
        }}
      />

      {/* Referenced-node delete confirmation (FRD 3.3 invariant 2) */}
      {store.deleteConfirmInfo && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
          onClick={() => store.cancelDeleteNode()}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-label="Move linked note to Trash"
            className="w-full max-w-sm bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-[10px] p-5 text-[var(--text-primary)] font-sans shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="text-[15px] font-semibold mb-2">Move a linked note to Trash?</div>
            <div className="text-[13px] text-[var(--text-muted)] mb-4 leading-relaxed">
              {store.deleteConfirmInfo.refCount === 1 ? '1 note links' : `${store.deleteConfirmInfo.refCount} notes link`} to
              &quot;{store.deleteConfirmInfo.title}&quot;. Those links will turn into plain text. Ctrl+Z
              brings both back.
            </div>
            <div className="flex justify-end space-x-2">
              <button
                type="button"
                onClick={() => store.cancelDeleteNode()}
                className="h-8 px-3 bg-[var(--bg-raised)] border border-[var(--border-strong)] rounded-[6px] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => store.confirmDeleteNode()}
                className="h-8 px-3 bg-[var(--red)] text-[var(--bg-app)] rounded-[6px] text-[12px] font-medium cursor-pointer hover:bg-[var(--red)]"
              >
                Move to Trash
              </button>
            </div>
          </div>
        </div>
      )}

      <TagPickerModal
        isOpen={Boolean(tagPickerTargetId)}
        onClose={() => setTagPickerTargetId(null)}
        onOpenSupertagCreator={(initialName) => {
          setSupertagModalConfig({ isOpen: true, tagId: null, initialName });
        }}
        onSelectTag={async (tagDefId) => {
          // Bulk mode: a multi-selection tags every selected node
          const selection = useWorkspaceStore.getState().selectedNodeIds;
          if (selection.length > 0) {
            for (const id of selection) {
              await store.applyTag(id, tagDefId);
            }
            store.clearSelection();
            setTagPickerTargetId(null);
            return;
          }
          if (tagPickerTargetId) {
            if (store.db) {
              const targetNode = await store.db.nodes.getById(tagPickerTargetId);
              if (targetNode && /#\s*$/.test(targetNode.content)) {
                const cleaned = targetNode.content.replace(/#\s*$/, '').trim();
                await store.updateNodeContent(tagPickerTargetId, cleaned);
              }
            }
            await store.applyTag(tagPickerTargetId, tagDefId);
          }
        }}
      />

      <FieldPickerModal
        isOpen={Boolean(fieldPickerTargetId)}
        nodeId={fieldPickerTargetId}
        onClose={() => setFieldPickerTargetId(null)}
        onDismiss={() => {
          const undo = fieldPickerDismissRef.current;
          fieldPickerDismissRef.current = undefined;
          setFieldPickerTargetId(null);
          undo?.();
        }}
      />

      <SupertagModal
        isOpen={supertagModalConfig.isOpen}
        tagId={supertagModalConfig.tagId}
        initialName={supertagModalConfig.initialName}
        onClose={() => setSupertagModalConfig({ isOpen: false })}
        onSaved={async (savedTagId) => {
          if (tagPickerTargetId && !supertagModalConfig.tagId) {
            if (store.db) {
              const targetNode = await store.db.nodes.getById(tagPickerTargetId);
              if (targetNode && /#\s*$/.test(targetNode.content)) {
                const cleaned = targetNode.content.replace(/#\s*$/, '').trim();
                await store.updateNodeContent(tagPickerTargetId, cleaned);
              }
            }
            await store.applyTag(tagPickerTargetId, savedTagId);
            setTagPickerTargetId(null);
          }
        }}
      />
      {/* First-run onboarding tour (Section 8) */}
      {store.isInitialized && !appSettings.onboarded && Object.keys(appSettings).length > 0 && (
        <OnboardingTour
          onFinish={async () => {
            await store.db?.settings.updateSettings({ onboarded: true });
            setAppSettings({ ...appSettings, onboarded: true });
          }}
        />
      )}
    </div>
    </MotionConfig>
  );
};
