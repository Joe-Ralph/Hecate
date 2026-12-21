import { describe, it, expect } from 'vitest';
import { toEditorDoc } from '../src/components/editor/inlineRefs';

describe('note editor content', () => {
  it('turns stored links and dates into their own pieces', () => {
    expect(toEditorDoc('Ask Sam about [[node:01ABC]] on [[date:2026-12-25]] ok')).toEqual({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Ask Sam about ' },
            { type: 'noteRef', attrs: { id: '01ABC' } },
            { type: 'text', text: ' on ' },
            { type: 'dateRef', attrs: { iso: '2026-12-25' } },
            { type: 'text', text: ' ok' },
          ],
        },
      ],
    });
  });

  it('keeps an empty note editable', () => {
    expect(toEditorDoc('')).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] });
  });
});
