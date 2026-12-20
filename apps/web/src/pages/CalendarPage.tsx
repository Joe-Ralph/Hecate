import React, { useState, useEffect } from 'react';
import { CalendarDays } from 'lucide-react';
import { NodeRecord } from '@hecate/core';
import { CalendarView } from '@hecate/ui';
import { useWorkspaceStore } from '../store/workspaceStore';
import { isoDateIn, resolveFieldType } from '../components/views/viewData';
import { useDisplayText } from '../store/useDisplayText';

export const CalendarPage: React.FC = () => {
  const store = useWorkspaceStore();
  const [dayNodeByIso, setDayNodeByIso] = useState<Map<string, NodeRecord>>(new Map());
  const [dayChildren, setDayChildren] = useState<NodeRecord[]>([]);
  const [dateByNodeId, setDateByNodeId] = useState<Map<string, string>>(new Map());
  const show = useDisplayText(dayChildren.map((n) => n.content));

  // Load all day notes and the nodes created under each day
  useEffect(() => {
    if (!store.db) return;
    async function load() {
      if (!store.db) return;
      const dayRows = await store.db.adapter.query<any>(
        "SELECT * FROM node WHERE kind = 'day' AND deleted_at IS NULL ORDER BY content ASC"
      );
      const childRows = await store.db.adapter.query<any>(
        `SELECT n.*, d.content AS day_iso
         FROM node n
         JOIN node d ON n.parent_id = d.id
         WHERE d.kind = 'day' AND n.deleted_at IS NULL AND d.deleted_at IS NULL
         ORDER BY n.position ASC`
      );

      const byIso = new Map<string, NodeRecord>();
      for (const row of dayRows) {
        byIso.set(row.content, row as NodeRecord);
      }

      const dateMap = new Map<string, string>();
      const shown = new Map<string, NodeRecord>();
      for (const row of childRows) {
        dateMap.set(row.id, row.day_iso);
        shown.set(row.id, row as NodeRecord);
      }

      // Notes with a date field (a task's Due, a meeting's Date) show on that
      // date too, the same way a panel's calendar view places them.
      const defRows = await store.db.adapter.query<any>(
        "SELECT id, content, meta FROM node WHERE kind = 'fieldDef' AND deleted_at IS NULL"
      );
      const dateDefIds = new Set(
        defRows
          .filter((d) => {
            const meta = d.meta ? JSON.parse(d.meta) : {};
            return resolveFieldType(d.content || '', meta.type || 'text', meta.options || []).type === 'date';
          })
          .map((d) => d.id as string)
      );
      if (dateDefIds.size > 0) {
        const valueRows = await store.db.adapter.query<any>(
          `SELECT f.parent_id AS node_id, f.meta AS field_meta, v.content AS value
           FROM node f
           JOIN node v ON v.parent_id = f.id
           JOIN node n ON n.id = f.parent_id
           WHERE f.kind = 'field' AND f.deleted_at IS NULL AND v.deleted_at IS NULL AND n.deleted_at IS NULL`
        );
        for (const row of valueRows) {
          const defId = row.field_meta ? JSON.parse(row.field_meta).fieldDefId : null;
          const iso = defId && dateDefIds.has(defId) ? isoDateIn(row.value) : null;
          if (!iso) continue;
          if (!shown.has(row.node_id)) {
            const node = await store.db.nodes.getById(row.node_id);
            if (!node) continue;
            shown.set(node.id, node);
          }
          dateMap.set(row.node_id, iso);
        }
      }

      setDayNodeByIso(byIso);
      setDayChildren(Array.from(shown.values()));
      setDateByNodeId(dateMap);
    }
    load();
  }, [store.db, store.version]);

  const handleDayClick = async (dateIso: string) => {
    if (!store.db) return;
    const existing = dayNodeByIso.get(dateIso);
    const dayNode = existing ?? (await store.db.nodes.getOrCreateDayNode(dateIso));
    store.openNode(dayNode.id);
  };

  const totalDays = dayNodeByIso.size;

  return (
    <div className="flex-1 overflow-y-auto px-8 py-6 font-sans text-[var(--text-primary)]">
      <div className="max-w-[960px] mx-auto space-y-6">
        {/* Header */}
        <div className="pb-4 border-b border-[var(--border-subtle)] flex items-end justify-between">
          <div>
            <div className="text-[12px] text-[var(--text-muted)] mb-1 font-semibold">
              Daily Notes
            </div>
            <h1 className="text-[34px] font-semibold leading-[40px] tracking-[-0.01em] text-[var(--text-primary)]">
              Calendar
            </h1>
          </div>

          <div className="flex items-center space-x-2 text-[12px] text-[var(--text-faint)]">
            <CalendarDays className="w-3.5 h-3.5" strokeWidth={2} />
            <span>
              {totalDays} {totalDays === 1 ? 'day' : 'days'} with notes
            </span>
          </div>
        </div>

        {/* Month grid — click a day to open its daily note, click a chip to open that node */}
        <CalendarView
          nodes={dayChildren.map((n) => ({ ...n, content: show(n.content) }))}
          getNodeDate={(n) => dateByNodeId.get(n.id) ?? null}
          onDayClick={handleDayClick}
          onNodeClick={(id) => store.openNode(id)}
        />

        <div className="text-[12px] text-[var(--text-faint)]">
          Click any day to open its daily note in a panel. Chips show nodes added that day.
        </div>
      </div>
    </div>
  );
};
