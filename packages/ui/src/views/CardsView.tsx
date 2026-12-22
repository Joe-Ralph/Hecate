import React, { useState } from 'react';
import { NodeRecord } from '@hecate/core';
import { Plus } from 'lucide-react';

export interface KanbanColumn {
  id: string;
  title: string;
  color?: string;
}

export interface CardsViewProps {
  columns?: KanbanColumn[];
  nodes?: NodeRecord[];
  getNodeColumnId?: (node: NodeRecord) => string;
  onMoveNode?: (nodeId: string, newColumnId: string) => void;
  onNodeClick?: (nodeId: string) => void;
  onAddCard?: (columnId: string) => void;
  className?: string;
}

export const CardsView: React.FC<CardsViewProps> = ({
  columns = [],
  nodes = [],
  getNodeColumnId = (n) => (n.done_at ? 'done' : 'todo'),
  onMoveNode = () => {},
  onNodeClick,
  onAddCard,
  className = '',
}) => {
  const [draggedNodeId, setDraggedNodeId] = useState<string | null>(null);
  const [overColumnId, setOverColumnId] = useState<string | null>(null);

  const safeColumns = columns || [];
  const safeNodes = nodes || [];

  return (
    <div className={`flex space-x-3 overflow-x-auto pb-4 items-start ${className}`}>
      {safeColumns.map((col) => {
        const columnNodes = safeNodes.filter((n) => getNodeColumnId(n) === col.id);

        return (
          <div
            key={col.id}
            onDragOver={(e) => {
              e.preventDefault();
              if (overColumnId !== col.id) setOverColumnId(col.id);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) setOverColumnId(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setOverColumnId(null);
              if (draggedNodeId) {
                onMoveNode(draggedNodeId, col.id);
                setDraggedNodeId(null);
              }
            }}
            className={`w-72 min-w-[288px] rounded-[10px] border flex flex-col font-sans transition-colors duration-120 ${
              overColumnId === col.id && draggedNodeId
                ? 'bg-[var(--bg-hover)] border-[var(--border-accent)]'
                : 'bg-[var(--bg-surface)] border-[var(--border-subtle)]'
            }`}
          >
            {/* Column Header */}
            <div className="p-3 border-b border-[var(--border-subtle)] flex items-center justify-between">
              <div className="flex items-center space-x-2">
                {col.color && (
                  <div
                    className="shrink-0 w-2 h-2"
                    style={{ backgroundColor: col.color }}
                  />
                )}
                <span className="text-[11px] font-medium text-[var(--text-primary)]">
                  {col.title}
                </span>
                <span className="text-[11px] font-mono text-[var(--text-faint)]">
                  ({columnNodes.length})
                </span>
              </div>

              {onAddCard && (
                <button
                  type="button"
                  onClick={() => onAddCard(col.id)}
                  className="text-[var(--text-faint)] hover:text-[var(--text-primary)] cursor-pointer"
                  title="Add card to column"
                >
                  <Plus className="w-3.5 h-3.5" strokeWidth={2} />
                </button>
              )}
            </div>

            {/* Cards Column Body */}
            <div className="p-2 space-y-2 min-h-[200px]">
              {columnNodes.length === 0 ? (
                <div className="py-8 text-center text-[var(--text-faint)] text-[12px] font-semibold">
                  Empty
                </div>
              ) : (
                columnNodes.map((node) => (
                  <div
                    key={node.id}
                    draggable
                    onDragStart={() => setDraggedNodeId(node.id)}
                    onDragEnd={() => {
                      setDraggedNodeId(null);
                      setOverColumnId(null);
                    }}
                    onClick={() => onNodeClick?.(node.id)}
                    className={`p-3 rounded-[8px] bg-[var(--bg-app)] border border-[var(--border-subtle)] hover:border-[var(--text-faint)] cursor-pointer group select-none animate-in fade-in zoom-in-95 transition-[opacity,border-color] duration-120 ${
                      draggedNodeId === node.id ? 'opacity-40' : ''
                    }`}
                  >
                    <div className="text-[13px] font-medium text-[var(--text-primary)] mb-1 leading-snug">
                      {node.content || <span className="italic text-[var(--text-faint)]">Untitled</span>}
                    </div>

                    {node.done_at && (
                      <div className="text-[11px] font-mono text-[var(--green)] mt-2">
                        Done
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
};
