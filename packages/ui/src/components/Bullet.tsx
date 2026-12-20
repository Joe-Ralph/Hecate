import React from 'react';

export interface BulletProps {
  hasChildren?: boolean;
  isCollapsed?: boolean;
  onClick?: (e: React.MouseEvent) => void;
  onDragStart?: (e: React.DragEvent) => void;
  draggable?: boolean;
  className?: string;
  title?: string;
}

export const Bullet: React.FC<BulletProps> = ({
  hasChildren = false,
  isCollapsed = false,
  onClick,
  onDragStart,
  draggable = true,
  className = '',
  title = 'Click to zoom, Cmd+Click to open in side panel, drag to move',
}) => {
  return (
    <div
      role="button"
      tabIndex={0}
      title={title}
      draggable={draggable}
      onDragStart={onDragStart}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onClick?.(e as any);
        }
      }}
      className={`w-5 h-5 flex items-center justify-center cursor-pointer select-none group shrink-0 ${className}`}
    >
      <div
        className={`rounded-full transition-colors duration-120 ${
          hasChildren
            ? isCollapsed
              ? 'w-[7px] h-[7px] bg-[var(--text-muted)] ring-[4px] ring-[var(--bg-active)] group-hover:bg-[var(--accent)]'
              : 'w-[9px] h-[9px] border-2 border-[var(--text-muted)] group-hover:border-[var(--accent)]'
            : 'w-[6px] h-[6px] bg-[var(--text-faint)] group-hover:bg-[var(--accent)]'
        }`}
      />
    </div>
  );
};
