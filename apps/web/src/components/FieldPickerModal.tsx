import React, { useState, useEffect, useRef } from 'react';
import { Database, Plus, Search, Calendar, List, Type, Hash, ToggleLeft } from 'lucide-react';
import { NodeRecord, FieldType } from '@hecate/core';
import { useWorkspaceStore } from '../store/workspaceStore';

const TYPE_NAMES: Record<string, string> = {
  nodeRef: 'note link',
  boolean: 'yes / no',
};

export interface FieldPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Closed without picking (Escape or a click outside). Falls back to onClose. */
  onDismiss?: () => void;
  nodeId: string | null;
}

export const FieldPickerModal: React.FC<FieldPickerModalProps> = ({
  isOpen,
  onClose,
  onDismiss,
  nodeId,
}) => {
  const dismiss = onDismiss ?? onClose;
  const store = useWorkspaceStore();
  const [query, setQuery] = useState('');
  const [allFields, setAllFields] = useState<NodeRecord[]>([]);
  const [selectedType, setSelectedType] = useState<FieldType>('text');
  const [optionsStr, setOptionsStr] = useState('Option 1, Option 2, Option 3');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setActiveIndex(0);
      setSelectedType('text');
      setTimeout(() => inputRef.current?.focus(), 50);
      if (store.db) {
        store.db.tags.getAllFieldDefs().then(setAllFields);
      }
    }
  }, [isOpen, store.db]);

  // Keep the highlighted row in view while arrowing through a long list
  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-row="${activeIndex}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  if (!isOpen || !nodeId) return null;

  const typed = query.trim();
  const filtered = allFields.filter((f) =>
    f.content.toLowerCase().includes(typed.toLowerCase())
  );
  // The last row always offers a new field; it can be picked once a name is typed
  const exactMatch = filtered.some((f) => f.content.toLowerCase() === typed.toLowerCase());
  const showNewRow = !exactMatch;
  const rowCount = filtered.length + (showNewRow ? 1 : 0);
  const newRowIndex = showNewRow ? filtered.length : -1;
  const active = Math.min(activeIndex, Math.max(rowCount - 1, 0));

  const refresh = () => useWorkspaceStore.setState((s) => ({ version: s.version + 1 }));

  const handleSelectField = async (fieldDefId: string) => {
    if (!store.db || !nodeId) return;
    await store.db.tags.addFieldToNode(nodeId, fieldDefId);
    refresh();
    onClose();
  };

  const handleCreateNewField = async () => {
    if (!store.db || !nodeId || !query.trim()) return;

    let optionsList: any[] | undefined = undefined;
    if (selectedType === 'options') {
      optionsList = optionsStr
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((label, idx) => ({
          id: `opt-${idx}-${label.toLowerCase().replace(/\s+/g, '-')}`,
          label,
        }));
    }

    const created = await store.db.tags.createFieldDef(query.trim(), {
      type: selectedType,
      options: optionsList,
    });

    await store.db.tags.addFieldToNode(nodeId, created.id);
    refresh();
    onClose();
  };

  const getFieldIcon = (type: string) => {
    switch (type) {
      case 'date':
        return <Calendar className="w-3.5 h-3.5 text-[var(--gold)]" />;
      case 'options':
        return <List className="w-3.5 h-3.5 text-[var(--blue)]" />;
      case 'number':
        return <Hash className="w-3.5 h-3.5 text-[var(--green)]" />;
      case 'boolean':
        return <ToggleLeft className="w-3.5 h-3.5 text-[var(--accent)]" />;
      default:
        return <Type className="w-3.5 h-3.5 text-[var(--text-muted)]" />;
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-28 bg-black/60 backdrop-blur-xs p-4"
      onClick={dismiss}
    >
      <div
        className="w-full max-w-sm bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-[10px] shadow-[var(--shadow-float)] text-[var(--text-primary)] font-sans overflow-hidden animate-in fade-in zoom-in-95 duration-120"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-3 border-b border-[var(--border-subtle)] flex items-center space-x-2.5 bg-[var(--bg-surface)]">
          <Database className="w-4 h-4 text-[var(--text-muted)]" strokeWidth={2} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            placeholder="Search fields or name a new one..."
            aria-activedescendant={rowCount > 0 ? `field-row-${active}` : undefined}
            className="flex-1 bg-transparent text-[var(--text-primary)] text-[13px] focus:outline-none"
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                dismiss();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (rowCount > 0) setActiveIndex((active + 1) % rowCount);
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (rowCount > 0) setActiveIndex((active - 1 + rowCount) % rowCount);
              } else if (e.key === 'Enter') {
                e.preventDefault();
                if (active === newRowIndex) {
                  if (typed) handleCreateNewField();
                } else if (filtered[active]) {
                  handleSelectField(filtered[active].id);
                }
              }
            }}
          />
        </div>

        <div ref={listRef} role="listbox" className="max-h-64 overflow-y-auto p-1.5 space-y-0.5">
          {filtered.map((f, i) => {
            const ftype = (f.meta as any)?.type || 'text';
            return (
              <div
                key={f.id}
                id={`field-row-${i}`}
                data-row={i}
                role="option"
                aria-selected={i === active}
                onClick={() => handleSelectField(f.id)}
                onMouseMove={() => i !== active && setActiveIndex(i)}
                className={`px-3 py-2 rounded-[6px] cursor-pointer flex items-center justify-between text-[13px] transition-colors ${
                  i === active ? 'bg-[var(--bg-hover)]' : ''
                }`}
              >
                <div className="flex items-center space-x-2.5">
                  {getFieldIcon(ftype)}
                  <span className="font-medium text-[var(--text-primary)]">{f.content}</span>
                </div>
                <span className="text-[12px] font-semibold text-[var(--text-faint)]">
                  {TYPE_NAMES[ftype] ?? ftype}
                </span>
              </div>
            );
          })}

          {showNewRow && (
            <div
              id={`field-row-${newRowIndex}`}
              data-row={newRowIndex}
              role="option"
              aria-selected={active === newRowIndex}
              aria-disabled={!typed}
              onMouseMove={() => active !== newRowIndex && setActiveIndex(newRowIndex)}
              className={`px-3 py-2 rounded-[6px] text-[13px] transition-colors ${
                filtered.length > 0 ? 'mt-1' : ''
              } ${active === newRowIndex ? 'bg-[var(--bg-hover)]' : ''}`}
            >
              <div className="flex items-center gap-2.5">
                <Plus className="shrink-0 w-3.5 h-3.5 text-[var(--accent)]" />
                {typed ? (
                  <button
                    type="button"
                    onClick={handleCreateNewField}
                    className="flex-1 min-w-0 text-left truncate cursor-pointer"
                  >
                    New field: <span className="font-medium">{typed}</span>
                  </button>
                ) : (
                  <span className="flex-1 text-[var(--text-muted)]">New field: type its name above</span>
                )}
                {typed && (
                  <select
                    value={selectedType}
                    onChange={(e) => setSelectedType(e.target.value as FieldType)}
                    onClick={(e) => e.stopPropagation()}
                    aria-label="Field type"
                    className="shrink-0 h-6 px-1.5 bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-[4px] text-[11px] text-[var(--text-primary)] focus:outline-none cursor-pointer"
                  >
                    <option value="text">Text</option>
                    <option value="date">Date</option>
                    <option value="options">Options</option>
                    <option value="number">Number</option>
                    <option value="boolean">Yes / no</option>
                  </select>
                )}
              </div>
              {typed && selectedType === 'options' && (
                <input
                  type="text"
                  value={optionsStr}
                  onChange={(e) => setOptionsStr(e.target.value)}
                  placeholder="Options, separated by commas"
                  aria-label="Options"
                  className="mt-2 w-full h-6 px-2 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-[4px] text-[11px] text-[var(--text-primary)] focus:outline-none"
                />
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
