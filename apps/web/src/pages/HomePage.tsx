import React, { useState, useEffect } from 'react';
import { Calendar, ChevronRight, List, Table as TableIcon, Kanban } from 'lucide-react';
import { NodeRecord } from '@hecate/core';
import { CaptureBar } from '@hecate/ui';
import { useWorkspaceStore } from '../store/workspaceStore';
import { OutlinerNode } from '../components/OutlinerNode';
import { searchNoteOptions } from '../lib/noteSearch';
import { getISOWeek, getISOWeekYear } from 'date-fns';

const TODAY_VIEWS = [
  { id: 'list', icon: List, label: 'List' },
  { id: 'table', icon: TableIcon, label: 'Table' },
  { id: 'cards', icon: Kanban, label: 'Cards' },
  { id: 'calendar', icon: Calendar, label: 'Calendar' },
] as const;

export interface HomePageProps {
  onOpenNodePicker?: (nodeId: string) => void;
  onOpenTagPicker?: (nodeId: string) => void;
  onOpenFieldPicker?: (nodeId: string, onDismiss?: () => void) => void;
  onEditSupertag?: (tagDefId: string) => void;
}

export const HomePage: React.FC<HomePageProps> = ({
  onOpenNodePicker,
  onOpenTagPicker,
  onOpenFieldPicker,
  onEditSupertag,
}) => {
  const store = useWorkspaceStore();
  const [todayNode, setTodayNode] = useState<NodeRecord | null>(null);
  const [todayChildren, setTodayChildren] = useState<NodeRecord[]>([]);
  const [openTasksCount, setOpenTasksCount] = useState<number>(0);
  const [referencesCount, setReferencesCount] = useState<number>(0);
  const [focusedNodeId, setFocusedNodeId] = useState<string | null>(null);
  const [availableTags, setAvailableTags] = useState<
    Array<{ id: string; name: string; color?: string; fieldCount?: number }>
  >([]);

  useEffect(() => {
    if (!store.db) return;
    store.db.tags.getAllTags().then((tags) => {
      setAvailableTags(
        tags.map((t) => ({
          id: t.id,
          name: t.content,
          color: (t.meta as any)?.color,
          fieldCount: (t.meta as any)?.fieldDefs?.length || 0,
        }))
      );
    });
  }, [store.db, store.version]);

  useEffect(() => {
    if (!store.db || !store.todayNodeId) return;
    let cancelled = false;

    async function load() {
      if (!store.db || !store.todayNodeId) return;
      const node = await store.db.nodes.getById(store.todayNodeId);
      const children = await store.db.nodes.getChildren(store.todayNodeId);
      const refs = await store.db.refs.getBacklinks(store.todayNodeId);

      // Open tasks anywhere under today: notes with a checkbox supertag (like #task) not yet done.
      // Plain notes are not tasks, so they don't count.
      const openRows = await store.db.adapter.query<{ c: number }>(
        `WITH RECURSIVE sub(id) AS (
           SELECT id FROM node WHERE parent_id = ? AND deleted_at IS NULL
           UNION ALL
           SELECT n.id FROM node n JOIN sub ON n.parent_id = sub.id WHERE n.deleted_at IS NULL
         )
         SELECT COUNT(DISTINCT n.id) AS c FROM node n
         JOIN sub ON sub.id = n.id
         JOIN node_tag nt ON nt.node_id = n.id
         JOIN node t ON t.id = nt.tag_def_id
         WHERE n.done_at IS NULL AND json_extract(t.meta, '$.showCheckbox') = 1`,
        [store.todayNodeId]
      );
      const openTasks = Number(openRows[0]?.c || 0);

      if (!cancelled) {
        setTodayNode(node);
        setTodayChildren(children);
        setOpenTasksCount(openTasks);
        setReferencesCount(refs.length);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [store.todayNodeId, store.version, store.db]);

  const handleCapture = (content: string) => store.captureToToday(content);
  const searchNotes = React.useCallback(
    async (q: string) => (store.db ? searchNoteOptions(store.db, q) : []),
    [store.db]
  );

  // Format date header
  const today = new Date();
  const weekdayName = today.toLocaleDateString('en-US', { weekday: 'long' }).toUpperCase();
  const formattedDate = today.toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });

  return (
    <div className="flex-1 overflow-y-auto px-7 py-6 font-sans text-[var(--text-primary)]">
      <div className="max-w-[760px] mx-auto space-y-6">
        {/* 3.4 Page Header (Date / Title) */}
        <div className="pb-2">
          <div className="text-[11px] font-mono text-[var(--text-muted)] mb-1.5">
            Calendar / {getISOWeekYear(today)} / Week {getISOWeek(today)}
          </div>
          <div className="flex items-center justify-between gap-4">
            <h1 className="text-[28px] font-bold leading-[36px] tracking-[-0.02em] text-[var(--text-primary)] flex items-center space-x-2">
              <span>{formattedDate}</span>
            </h1>
            {/* Same views as any panel: Outline here, the others open today's note in a panel */}
            <div className="flex items-center p-0.5 bg-[var(--bg-track)] border border-[var(--border-subtle)] rounded-[8px]" role="group" aria-label="View">
              {TODAY_VIEWS.map((v) => {
                const Icon = v.icon;
                const active = v.id === 'list';
                return (
                  <button
                    key={v.id}
                    type="button"
                    aria-pressed={active}
                    title={`${v.label} view`}
                    onClick={() => {
                      if (v.id !== 'list' && store.todayNodeId) store.openNode(store.todayNodeId, false, v.id);
                    }}
                    className={`px-2.5 py-1 rounded-[6px] flex items-center space-x-1.5 text-[12px] font-medium cursor-pointer transition-colors duration-120 ${
                      active
                        ? 'bg-[var(--bg-segment)] text-[var(--text-primary)] shadow-xs'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" strokeWidth={2} />
                    <span className="hidden md:inline">{v.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* One-line summary counts */}
          <div className="text-[13px] text-[var(--text-muted)] mt-2 flex items-center space-x-2">
            <span className="hover:text-[var(--accent)] cursor-pointer transition-colors">
              {openTasksCount} open {openTasksCount === 1 ? 'task' : 'tasks'}
            </span>
            <span>·</span>
            <span className="hover:text-[var(--accent)] cursor-pointer transition-colors">
              {referencesCount} {referencesCount === 1 ? 'note links' : 'notes link'} to today
            </span>
          </div>
        </div>

        {/* 3.9 Docked Capture Bar */}
        <div>
          <CaptureBar
            onCapture={handleCapture}
            availableTags={availableTags}
            searchNotes={searchNotes}
            placeholder="Capture anything…"
          />
        </div>

        {/* Outline Rows (Section 3.5 & Section 7 States Catalog) */}
        <div className="space-y-1 pt-2">
          {todayChildren.map((child) => (
            <OutlinerNode
              key={child.id}
              node={child}
              depth={0}
              focusedNodeId={focusedNodeId}
              onFocusNode={(id) => setFocusedNodeId(id)}
              onOpenNodePicker={onOpenNodePicker}
              onOpenTagPicker={onOpenTagPicker}
              onOpenFieldPicker={onOpenFieldPicker}
              onEditSupertag={onEditSupertag}
            />
          ))}

          {/* Empty day state (Section 7) */}
          {todayChildren.length === 0 && (
            <div className="p-8 border border-dashed border-[var(--border-subtle)] rounded-[10px] text-center text-[var(--text-muted)] text-[14px]">
              Start writing, or press <kbd className="font-mono text-[12px] bg-[var(--bg-raised)] px-1.5 py-0.5 rounded-[4px] border border-[var(--border-subtle)] text-[var(--text-primary)]">C</kbd> to capture
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
