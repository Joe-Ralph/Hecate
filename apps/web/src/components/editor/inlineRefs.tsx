import React from 'react';
import { Node, NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';
import { useDisplayText } from '../../store/useDisplayText';
import { dayLabel } from '../../lib/dayLabel';

/**
 * Links and dates inside the note editor. Each is one piece the cursor steps
 * over, shown as the note's name or a readable date, and saved as the same
 * [[node:…]] / [[date:…]] text the rest of Hecate reads.
 */

const TOKEN = /(\[\[node:[A-Za-z0-9_-]+\]\]|\[\[date:\d{4}-\d{2}-\d{2}\]\])/g;

const chipClass =
  'inline align-baseline text-[var(--accent)] underline decoration-[var(--accent-decoration)] decoration-dashed underline-offset-4 cursor-default';

const NoteRefView: React.FC<{ node: { attrs: { id: string } }; selected: boolean }> = ({ node, selected }) => {
  const token = `[[node:${node.attrs.id}]]`;
  const show = useDisplayText([token]);
  const title = show(token);
  return (
    <NodeViewWrapper
      as="span"
      data-note-ref={node.attrs.id}
      className={`${chipClass} ${selected ? 'bg-[var(--bg-accent-soft)] rounded-[3px]' : ''}`}
    >
      {title && title !== token ? title : '…'}
    </NodeViewWrapper>
  );
};

const DateRefView: React.FC<{ node: { attrs: { iso: string } }; selected: boolean }> = ({ node, selected }) => (
  <NodeViewWrapper
    as="span"
    data-date-ref={node.attrs.iso}
    className={`inline-block align-baseline px-1.5 mx-0.5 rounded-[4px] bg-[var(--bg-raised)] border text-[12px] text-[var(--accent)] ${
      selected ? 'border-[var(--accent)]' : 'border-[var(--border-subtle)]'
    }`}
  >
    {dayLabel(node.attrs.iso)}
  </NodeViewWrapper>
);

export const NoteRef = Node.create({
  name: 'noteRef',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return { id: { default: null, renderHTML: () => ({}) } };
  },
  parseHTML() {
    return [{ tag: 'span[data-note-ref]', getAttrs: (el) => ({ id: (el as HTMLElement).getAttribute('data-note-ref') }) }];
  },
  renderHTML({ node }) {
    return ['span', { 'data-note-ref': node.attrs.id }, `[[node:${node.attrs.id}]]`];
  },
  renderText({ node }) {
    return `[[node:${node.attrs.id}]]`;
  },
  addNodeView() {
    return ReactNodeViewRenderer(NoteRefView as any, { as: 'span' });
  },
});

export const DateRef = Node.create({
  name: 'dateRef',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return { iso: { default: null, renderHTML: () => ({}) } };
  },
  parseHTML() {
    return [{ tag: 'span[data-date-ref]', getAttrs: (el) => ({ iso: (el as HTMLElement).getAttribute('data-date-ref') }) }];
  },
  renderHTML({ node }) {
    return ['span', { 'data-date-ref': node.attrs.iso }, `[[date:${node.attrs.iso}]]`];
  },
  renderText({ node }) {
    return `[[date:${node.attrs.iso}]]`;
  },
  addNodeView() {
    return ReactNodeViewRenderer(DateRefView as any, { as: 'span' });
  },
});

type Inline = { type: 'text'; text: string } | { type: 'noteRef'; attrs: { id: string } } | { type: 'dateRef'; attrs: { iso: string } };

/** Editor content for stored text: one paragraph per line, links and dates as their own pieces. */
export function toEditorDoc(content: string) {
  const lines = (content || '').split(/\n+/);
  return {
    type: 'doc',
    content: lines.map((line) => {
      const parts: Inline[] = [];
      for (const piece of line.split(TOKEN)) {
        if (!piece) continue;
        const node = piece.match(/^\[\[node:([A-Za-z0-9_-]+)\]\]$/);
        const date = piece.match(/^\[\[date:(\d{4}-\d{2}-\d{2})\]\]$/);
        if (node) parts.push({ type: 'noteRef', attrs: { id: node[1] } });
        else if (date) parts.push({ type: 'dateRef', attrs: { iso: date[1] } });
        else parts.push({ type: 'text', text: piece });
      }
      return parts.length ? { type: 'paragraph', content: parts } : { type: 'paragraph' };
    }),
  };
}
