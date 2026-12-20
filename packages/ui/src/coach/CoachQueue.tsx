import React, { useEffect, useRef, useState } from 'react';
import { RefreshCw, ChevronDown, ChevronUp, RotateCcw } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { Reflection, SkipReason, UserAction } from '@hecate/reflection';
import { ExplainModal } from './ExplainModal';
import { TimerModal } from './TimerModal';

export interface CoachQueueProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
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

const KEYS: Array<{ key: string; label: string }> = [
  { key: 'enter', label: 'start' },
  { key: 'd', label: 'done' },
  { key: 'l', label: 'later' },
  { key: 'b', label: 'too big' },
  { key: 'x', label: 'not for me' },
  { key: '?', label: 'why' },
  { key: 'z', label: 'undo' },
];

/**
 * The coach as a queue along the bottom of the work area: up to three small
 * things for today, numbered, with time and reason, worked from the keyboard.
 */
export const CoachQueue: React.FC<CoachQueueProps> = ({
  collapsed,
  onToggleCollapse,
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
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      const next =
        e.key === 'ArrowRight'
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

  if (collapsed) {
    return (
      <div
        className={`shrink-0 h-9 px-3 flex items-center justify-between rounded-[10px] bg-[var(--bg-panel)] border border-[var(--border-subtle)] font-mono text-[11px] text-[var(--text-muted)] ${className}`}
      >
        <span>
          Suggested · {items.length} for today
        </span>
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label="Show suggestions (Cmd+Shift+\)"
          title="Show suggestions (Cmd+Shift+\)"
          className="h-7 px-2 rounded-[6px] flex items-center gap-1 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <ChevronUp className="w-3.5 h-3.5" strokeWidth={2} />
          Show
        </button>
      </div>
    );
  }

  return (
    <>
      <section
        aria-label="Suggested for today"
        onKeyDown={onKeyDown}
        className={`shrink-0 flex flex-wrap items-stretch rounded-[10px] bg-[var(--bg-panel)] border border-[var(--border-subtle)] overflow-hidden font-sans text-[var(--text-primary)] select-none ${className}`}
      >
        <div className="w-[136px] shrink-0 px-4 py-3 flex flex-col justify-between gap-2">
          <div className="leading-[18px]">
            <div className="text-[12px] font-semibold text-[var(--text-muted)]">Suggested</div>
            <div className="font-mono text-[11px] text-[var(--text-primary)]">{items.length} for today</div>
          </div>
          <div className="flex items-center gap-1 text-[var(--text-muted)]">
            <button
              type="button"
              onClick={onRefreshCoach}
              disabled={isRefreshing}
              aria-label="Refresh suggestions"
              title="Refresh suggestions"
              className={`w-7 h-7 rounded-[6px] flex items-center justify-center hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer ${
                isRefreshing ? 'animate-spin text-[var(--accent)]' : ''
              }`}
            >
              <RefreshCw className="w-3.5 h-3.5" strokeWidth={2} />
            </button>
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label="Hide suggestions (Cmd+Shift+\)"
              title="Hide suggestions (Cmd+Shift+\)"
              className="w-7 h-7 rounded-[6px] flex items-center justify-center hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <ChevronDown className="w-4 h-4" strokeWidth={2} />
            </button>
          </div>
        </div>

        {items.length === 0 && (
          <div className="flex-1 min-w-[240px] px-4 py-3 border-l border-[var(--border-subtle)] flex items-center text-[13px] text-[var(--text-muted)]">
            Nothing suggested right now. New ones come from what you write.
          </div>
        )}

        {items.map((ref, idx) => {
          const active = idx === activeIndex;
          const source = ref.sourceNodeIds[0];
          return (
            <div
              key={ref.id}
              className={`flex-1 min-w-[220px] border-l border-[var(--border-subtle)] flex flex-col animate-in fade-in rise-in duration-140 ${
                active ? 'bg-[var(--bg-raised)]' : ''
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
                className="text-left px-4 pt-3 pb-1.5 cursor-pointer focus-visible:outline-offset-[-2px]"
              >
                <span className="flex items-center justify-between font-mono text-[11px]">
                  <span className={active ? 'text-[var(--accent)] font-medium' : 'text-[var(--text-muted)]'}>
                    {idx + 1}
                    {active ? ' · now' : ''}
                  </span>
                  <span className="text-[var(--text-muted)]">{ref.durationMin} min</span>
                </span>
                <span className="block mt-1 text-[14px] leading-[20px] font-medium truncate">{ref.title}</span>
                <span className="block mt-0.5 text-[12px] leading-[18px] text-[var(--text-muted)] truncate">
                  {ref.rationale}
                </span>
              </button>
              <div className="px-3 pb-2.5 flex flex-wrap items-center gap-1 text-[12px]">
                <button
                  type="button"
                  onClick={() => runKey(ref, 'Enter')}
                  className={`h-7 px-2.5 rounded-[6px] font-medium cursor-pointer ${
                    active
                      ? 'bg-[var(--accent)] text-[var(--on-accent)] hover:bg-[var(--accent-hover)]'
                      : 'border border-[var(--border-strong)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  Start
                </button>
                <button
                  type="button"
                  onClick={() => runKey(ref, 'l')}
                  className="h-7 px-2 rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  Later
                </button>
                <button
                  type="button"
                  onClick={() => runKey(ref, 'b')}
                  className="h-7 px-2 rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  Too big
                </button>
                <button
                  type="button"
                  onClick={() => runKey(ref, 'x')}
                  className="h-7 px-2 rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  Not for me
                </button>
                {source && onOpenSourceNode && (
                  <button
                    type="button"
                    onClick={() => onOpenSourceNode(source, true)}
                    title={sourceNodeTitles[source] ? `Open “${sourceNodeTitles[source]}” beside this panel` : 'Open the note it came from'}
                    className="h-7 px-2 rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    Note
                  </button>
                )}
              </div>
            </div>
          );
        })}

        <div className="w-[208px] shrink-0 px-4 py-3 border-l border-[var(--border-subtle)] font-mono text-[11px] leading-[20px] text-[var(--text-muted)] hidden xl:block">
          {KEYS.map((k) => (
            <span key={k.key} className="inline-block mr-2.5 whitespace-nowrap">
              <span className="text-[var(--text-primary)]">{k.key}</span> {k.label}
            </span>
          ))}
          <button
            type="button"
            onClick={onOpenReflections}
            className="block mt-1 text-[var(--accent)] hover:underline cursor-pointer"
          >
            Week in review
          </button>
        </div>
      </section>

      <AnimatePresence>
      {undo && (
        <motion.div
          key="undo"
          role="status"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0, transition: { duration: 0.2, ease: [0.23, 1, 0.32, 1] } }}
          exit={{ opacity: 0, y: 4, transition: { duration: 0.12 } }}
          className="fixed bottom-24 left-1/2 -translate-x-1/2 z-50 bg-[var(--bg-panel)] border border-[var(--border-strong)] text-[var(--text-primary)] px-4 py-2.5 rounded-[10px] shadow-[var(--shadow-float)] flex items-center gap-3 font-sans"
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
