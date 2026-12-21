import React, { useEffect, useRef, useState } from 'react';
import { RefreshCw, RotateCcw, PanelRightClose, Sparkles, MoreHorizontal, ArrowRight } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { Reflection, SkipReason, UserAction } from '@hecate/reflection';
import { ExplainModal } from './ExplainModal';
import { TimerModal } from './TimerModal';

export const UP_NEXT_MIN_WIDTH = 260;
export const UP_NEXT_MAX_WIDTH = 560;
export const UP_NEXT_DEFAULT_WIDTH = 320;
/** Wide enough to show every action on the card instead of the ··· menu. */
const WIDE = 400;

export interface UpNextPanelProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  /** Panel width in px while open. */
  width: number;
  onWidthChange: (width: number) => void;
  isRefreshing: boolean;
  onRefreshCoach: () => void;
  reflections?: Reflection[];
  onActReflection?: (
    id: string,
    action: UserAction
  ) => Promise<{ undoToken?: string; replacement?: Reflection } | void>;
  onUndoReflection?: () => Promise<void>;
  onOpenSourceNode?: (nodeId: string, openInSidePanel?: boolean) => void;
  sourceNodeTitles?: Record<string, string>;
  onOpenReflections: () => void;
  className?: string;
}

export const clampUpNextWidth = (w: number) =>
  Math.round(Math.min(UP_NEXT_MAX_WIDTH, Math.max(UP_NEXT_MIN_WIDTH, w)));

/**
 * Up next: today's suggestions as a panel on the right, beside the notes.
 * Drag its left edge to widen or narrow it (double-click resets), or fold
 * it to a thin strip. Keys work while focus is inside: up/down to move,
 * Enter start, d done, l later, b too big, x not for me, ? why, z undo.
 */
export const UpNextPanel: React.FC<UpNextPanelProps> = ({
  collapsed,
  onToggleCollapse,
  width,
  onWidthChange,
  isRefreshing,
  onRefreshCoach,
  reflections = [],
  onActReflection,
  onUndoReflection,
  onOpenSourceNode,
  sourceNodeTitles = {},
  onOpenReflections,
  className = '',
}) => {
  const [activeIndex, setActiveIndex] = useState(0);
  const [explaining, setExplaining] = useState<Reflection | null>(null);
  const [timing, setTiming] = useState<Reflection | null>(null);
  const [undo, setUndo] = useState<{ label: string; secondsLeft: number } | null>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const items = [...reflections]
    .sort((a, b) => (a.slot || 99) - (b.slot || 99))
    .slice(0, 3);

  useEffect(() => {
    if (activeIndex > items.length - 1) setActiveIndex(Math.max(0, items.length - 1));
  }, [items.length, activeIndex]);

  useEffect(() => {
    if (!undo) return;
    const t = setInterval(() => {
      setUndo((u) => (!u || u.secondsLeft <= 1 ? null : { ...u, secondsLeft: u.secondsLeft - 1 }));
    }, 1000);
    return () => clearInterval(t);
  }, [undo]);

  const act = async (ref: Reflection, action: UserAction, undoLabel?: string) => {
    if (!onActReflection) return;
    const res = await onActReflection(ref.id, action);
    if (undoLabel && res && res.undoToken) setUndo({ label: undoLabel, secondsLeft: 5 });
  };

  const skip = (ref: Reflection, reason: SkipReason, label: string) =>
    act(ref, { type: 'skip', reason }, label);

  const handleUndo = async () => {
    setUndo(null);
    if (onUndoReflection) await onUndoReflection();
  };

  const runKey = (ref: Reflection, key: string) => {
    switch (key) {
      case 'Enter':
        setTiming(ref);
        act(ref, { type: 'start' });
        return true;
      case 'd':
        act(ref, { type: 'done' });
        return true;
      case 'l':
        skip(ref, 'not_now', 'Moved to later');
        return true;
      case 'b':
        skip(ref, 'too_big', 'Marked too big');
        return true;
      case 'x':
        skip(ref, 'not_relevant', 'Will not suggest this again');
        return true;
      case '?':
        setExplaining(ref);
        return true;
      case 'z':
        handleUndo();
        return true;
      default:
        return false;
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      const next =
        e.key === 'ArrowDown' || e.key === 'ArrowRight'
          ? Math.min(items.length - 1, activeIndex + 1)
          : Math.max(0, activeIndex - 1);
      setActiveIndex(next);
      itemRefs.current[next]?.focus();
      e.preventDefault();
      return;
    }
    const ref = items[activeIndex];
    if (ref && runKey(ref, e.key)) e.preventDefault();
  };

  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const wide = width >= WIDE;

  // Close the ··· menu on any outside click
  useEffect(() => {
    if (!menuFor) return;
    const close = () => setMenuFor(null);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [menuFor]);

  const startDrag = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    setDragging(true);
    const move = (ev: PointerEvent) => onWidthChange(clampUpNextWidth(startW + (startX - ev.clientX)));
    const up = () => {
      setDragging(false);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const onHandleKey = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 48 : 16;
    if (e.key === 'ArrowLeft') onWidthChange(clampUpNextWidth(width + step));
    else if (e.key === 'ArrowRight') onWidthChange(clampUpNextWidth(width - step));
    else if (e.key === 'Home') onWidthChange(UP_NEXT_MAX_WIDTH);
    else if (e.key === 'End') onWidthChange(UP_NEXT_MIN_WIDTH);
    else return;
    e.preventDefault();
  };

  const quiet =
    'h-7 px-2 rounded-[6px] text-[12.5px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer';

  if (collapsed) {
    return (
      <aside
        aria-label="Up next (folded)"
        className={`shrink-0 w-11 h-full rounded-[10px] bg-[var(--bg-panel)] border border-[var(--border-subtle)] flex flex-col items-center py-2.5 gap-2 ${className}`}
      >
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label={`Show Up next, ${items.length} for today (Ctrl+Shift+\\)`}
          title="Show Up next (Ctrl+Shift+\\)"
          className="relative w-8 h-8 rounded-[8px] flex items-center justify-center text-[var(--accent)] hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          <Sparkles className="w-4 h-4" strokeWidth={2} />
          {items.length > 0 && (
            <span className="absolute -top-0.5 -right-0.5 min-w-4 h-4 px-1 rounded-full bg-[var(--accent)] text-[var(--on-accent)] text-[10px] font-semibold leading-4 text-center">
              {items.length}
            </span>
          )}
        </button>
        <span
          className="mt-1 text-[11px] font-medium text-[var(--text-muted)] [writing-mode:vertical-rl] rotate-180 select-none"
          aria-hidden
        >
          Up next
        </span>
      </aside>
    );
  }

  return (
    <>
      <aside
        aria-label="Up next"
        onKeyDown={onKeyDown}
        style={{ width }}
        className={`relative shrink-0 h-full rounded-[10px] bg-[var(--bg-panel)] border border-[var(--border-subtle)] flex flex-col font-sans text-[var(--text-primary)] ${
          dragging ? 'select-none' : ''
        } ${className}`}
      >
        {/* Drag the left edge to widen or narrow; double-click resets */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize Up next"
          aria-valuemin={UP_NEXT_MIN_WIDTH}
          aria-valuemax={UP_NEXT_MAX_WIDTH}
          aria-valuenow={width}
          tabIndex={0}
          onPointerDown={startDrag}
          onDoubleClick={() => onWidthChange(UP_NEXT_DEFAULT_WIDTH)}
          onKeyDown={onHandleKey}
          title="Drag to resize · double-click to reset"
          className="group/rs absolute -left-[7px] top-0 bottom-0 w-3 z-10 cursor-col-resize flex justify-center focus-visible:outline-none"
        >
          <span
            className={`w-[2px] h-full rounded-full transition-colors ${
              dragging ? 'bg-[var(--accent)]' : 'bg-transparent group-hover/rs:bg-[var(--border-accent)] group-focus-visible/rs:bg-[var(--accent)]'
            }`}
          />
        </div>

        <div className="h-12 shrink-0 px-4 border-b border-[var(--border-subtle)] flex items-center gap-2">
          <h2 className="text-[13px] font-semibold">Up next</h2>
          <span className="text-[12px] text-[var(--text-muted)]">{items.length} for today</span>
          <div className="ml-auto flex items-center gap-0.5 text-[var(--text-muted)]">
            <button
              type="button"
              onClick={onRefreshCoach}
              disabled={isRefreshing}
              aria-label="New ideas"
              title="New ideas"
              className={`w-7 h-7 rounded-[6px] flex items-center justify-center hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer ${
                isRefreshing ? 'animate-spin text-[var(--accent)]' : ''
              }`}
            >
              <RefreshCw className="w-3.5 h-3.5" strokeWidth={2} />
            </button>
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label="Fold Up next (Ctrl+Shift+\\)"
              title="Fold Up next (Ctrl+Shift+\\)"
              className="w-7 h-7 rounded-[6px] flex items-center justify-center hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <PanelRightClose className="w-4 h-4" strokeWidth={2} />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-3 flex flex-col gap-2.5">
          {items.length === 0 && (
            <p className="px-1 py-2 text-[13px] leading-[19px] text-[var(--text-muted)]">
              Nothing suggested right now. New ideas come from what you write.
            </p>
          )}

          {items.map((ref, idx) => {
            const active = idx === activeIndex;
            const source = ref.sourceNodeIds[0];
            const menu = (
              <>
                {!wide && (
                  <>
                    <MenuItem onClick={() => runKey(ref, 'b')}>Too big</MenuItem>
                    <MenuItem onClick={() => runKey(ref, 'x')}>Not for me</MenuItem>
                  </>
                )}
                <MenuItem onClick={() => runKey(ref, 'd')}>Already done</MenuItem>
                <MenuItem onClick={() => runKey(ref, '?')}>Why this?</MenuItem>
                {source && onOpenSourceNode && (
                  <MenuItem onClick={() => onOpenSourceNode(source, true)}>
                    Open {sourceNodeTitles[source] ? `“${sourceNodeTitles[source]}”` : 'the note'}
                  </MenuItem>
                )}
              </>
            );
            return (
              <div
                key={ref.id}
                className={`relative rounded-[10px] border p-3.5 animate-in fade-in rise-in duration-140 transition-colors ${
                  menuFor === ref.id ? 'z-20' : ''
                } ${
                  active
                    ? 'bg-[var(--bg-accent-dim)] border-[var(--border-accent)]'
                    : 'bg-[var(--bg-panel)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                }`}
              >
                <button
                  type="button"
                  ref={(el) => {
                    itemRefs.current[idx] = el;
                  }}
                  onFocus={() => setActiveIndex(idx)}
                  onClick={() => setActiveIndex(idx)}
                  aria-current={active ? 'true' : undefined}
                  className="block w-full text-left cursor-pointer focus-visible:outline-offset-2"
                >
                  <span className="flex items-center justify-between text-[11.5px]">
                    <span className={`font-semibold ${active ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'}`}>
                      {idx + 1}
                      {ref.category ? ` · ${ref.category.charAt(0).toUpperCase()}${ref.category.slice(1).replace(/_/g, ' ')}` : ''}
                    </span>
                    <span className="font-mono text-[11px] text-[var(--text-muted)]">{ref.durationMin} min</span>
                  </span>
                  <span className="block mt-1.5 text-[14px] leading-[20px] font-semibold">{ref.title}</span>
                  {ref.rationale && (
                    <span className="block mt-1 text-[12.5px] leading-[18px] text-[var(--text-muted)]">
                      {ref.rationale}
                    </span>
                  )}
                </button>
                <div className="mt-3 flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={() => runKey(ref, 'Enter')}
                    className={`h-7 px-3 rounded-[6px] text-[12.5px] font-medium cursor-pointer ${
                      active
                        ? 'bg-[var(--accent)] text-[var(--on-accent)] hover:bg-[var(--accent-hover)]'
                        : 'border border-[var(--border-strong)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    Start
                  </button>
                  <button type="button" onClick={() => runKey(ref, 'l')} className={quiet}>
                    Later
                  </button>
                  {wide && (
                    <>
                      <button type="button" onClick={() => runKey(ref, 'b')} className={quiet}>
                        Too big
                      </button>
                      <button type="button" onClick={() => runKey(ref, 'x')} className={quiet}>
                        Not for me
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    aria-label="More"
                    aria-haspopup="menu"
                    aria-expanded={menuFor === ref.id}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={() => setMenuFor(menuFor === ref.id ? null : ref.id)}
                    className={`${quiet} ml-auto w-7 px-0 flex items-center justify-center`}
                  >
                    <MoreHorizontal className="w-4 h-4" />
                  </button>
                </div>
                {menuFor === ref.id && (
                  <div
                    role="menu"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={() => setMenuFor(null)}
                    className="absolute right-2 top-full -mt-2 z-20 min-w-[180px] p-1 rounded-[10px] bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-[var(--shadow-float)] animate-in fade-in zoom-in-95 duration-100 origin-top-right"
                  >
                    {menu}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="shrink-0 px-4 h-11 border-t border-[var(--border-subtle)] flex items-center">
          <button
            type="button"
            onClick={onOpenReflections}
            className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[var(--accent)] hover:underline underline-offset-2 cursor-pointer"
          >
            Week in review <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </aside>

      <AnimatePresence>
      {undo && (
        <motion.div
          key="undo"
          role="status"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0, transition: { duration: 0.2, ease: [0.23, 1, 0.32, 1] } }}
          exit={{ opacity: 0, y: 4, transition: { duration: 0.12 } }}
          className="fixed bottom-12 right-6 z-50 bg-[var(--bg-panel)] border border-[var(--border-strong)] text-[var(--text-primary)] px-4 py-2.5 rounded-[10px] shadow-[var(--shadow-float)] flex items-center gap-3 font-sans"
        >
          <span className="text-[13px]">{undo.label}</span>
          <button
            type="button"
            onClick={handleUndo}
            className="h-7 px-2.5 bg-[var(--accent)] text-[var(--on-accent)] text-[12px] font-medium rounded-[6px] hover:bg-[var(--accent-hover)] cursor-pointer flex items-center gap-1"
          >
            <RotateCcw className="w-3 h-3" />
            Undo ({undo.secondsLeft}s)
          </button>
        </motion.div>
      )}
      </AnimatePresence>

      {explaining && (
        <ExplainModal
          reflection={explaining}
          onClose={() => setExplaining(null)}
          onOpenSourceNode={onOpenSourceNode}
          sourceNodeTitles={sourceNodeTitles}
        />
      )}

      {timing && (
        <TimerModal
          title={timing.title}
          durationMin={timing.durationMin}
          onComplete={() => {
            act(timing, { type: 'done' });
            setTiming(null);
          }}
          onClose={() => setTiming(null)}
        />
      )}
    </>
  );
};

const MenuItem: React.FC<{ onClick: () => void; children: React.ReactNode }> = ({ onClick, children }) => (
  <button
    type="button"
    role="menuitem"
    onClick={onClick}
    className="w-full text-left px-2.5 h-8 rounded-[6px] text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer truncate"
  >
    {children}
  </button>
);
