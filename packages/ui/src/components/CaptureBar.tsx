import React, { useState, useRef, useEffect } from 'react';
import { Plus, FileText, CalendarDays } from 'lucide-react';
import { suggestDates, DateSuggestion } from '@hecate/core';

export interface CaptureBarTagOption {
  id: string;
  name: string;
  color?: string;
  fieldCount?: number;
}

export interface CaptureBarNoteOption {
  id: string;
  title: string;
  /** Where the note lives, e.g. "Mon 21 Dec". */
  detail?: string;
}

export interface CaptureBarProps {
  onCapture: (content: string) => void;
  placeholder?: string;
  className?: string;
  availableTags?: CaptureBarTagOption[];
  /** Notes matching what follows [[ (recent notes when empty). Without it, [[ shows no list. */
  searchNotes?: (query: string) => Promise<CaptureBarNoteOption[]>;
}

/** The [[ link or @ date list, open while the cursor sits after the trigger. */
type PopState = { kind: 'link' | 'date'; query: string; from: number; to: number } | null;

export const CaptureBar: React.FC<CaptureBarProps> = ({
  onCapture,
  placeholder = 'Capture anything…',
  className = '',
  availableTags = [],
  searchNotes,
}) => {
  const [value, setValue] = useState('');
  const [pop, setPop] = useState<PopState>(null);
  const [noteResults, setNoteResults] = useState<CaptureBarNoteOption[]>([]);
  // Titles picked from the [[ list, so the capture links to that exact note
  const pickedLinks = useRef(new Map<string, string>());
  const [hashState, setHashState] = useState<{
    active: boolean;
    prefix: string;
    from: number;
    to: number;
  }>({
    active: false,
    prefix: '',
    from: 0,
    to: 0,
  });
  const [activeIndex, setActiveIndex] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Global 'C' shortcut to focus capture bar when not editing
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const activeTag = document.activeElement?.tagName;
      const isInput =
        activeTag === 'INPUT' ||
        activeTag === 'TEXTAREA' ||
        (document.activeElement as HTMLElement)?.isContentEditable;
      if (e.key.toLowerCase() === 'c' && !isInput && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Close dropdown on outside click
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setHashState({ active: false, prefix: '', from: 0, to: 0 });
        setPop(null);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Notes for the [[ list, newest query wins
  useEffect(() => {
    if (pop?.kind !== 'link' || !searchNotes) {
      setNoteResults([]);
      return;
    }
    let alive = true;
    searchNotes(pop.query.trim())
      .then((r) => alive && setNoteResults(r.slice(0, 8)))
      .catch(() => alive && setNoteResults([]));
    return () => {
      alive = false;
    };
  }, [pop?.kind, pop?.query, searchNotes]);

  const checkPopTrigger = (val: string, cursor: number) => {
    const textBefore = val.slice(0, cursor);
    const link = textBefore.match(/\[\[([^\[\]]*)$/);
    if (link) {
      setPop({ kind: 'link', query: link[1], from: cursor - link[1].length - 2, to: cursor });
      setActiveIndex(0);
      return;
    }
    const date = textBefore.match(/(?:^|\s)@((?:[a-zA-Z0-9-]+(?: [a-zA-Z0-9]+){0,2})?)$/);
    if (date && suggestDates(date[1]).length > 0) {
      setPop({ kind: 'date', query: date[1], from: cursor - date[1].length - 1, to: cursor });
      setActiveIndex(0);
      return;
    }
    setPop(null);
  };

  const replaceRange = (from: number, to: number, text: string) => {
    const newValue = `${value.slice(0, from)}${text}${value.slice(to).trimStart()}`;
    const cursor = from + text.length;
    setValue(newValue);
    setPop(null);
    setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(cursor, cursor);
    }, 10);
  };

  const pickNote = (note: { id?: string; title: string }) => {
    if (!pop) return;
    const title = note.title.replace(/[\[\]]/g, '').trim();
    if (!title) return;
    if (note.id) pickedLinks.current.set(title.toLowerCase(), note.id);
    replaceRange(pop.from, pop.to, `[[${title}]] `);
  };

  const pickDate = (d: DateSuggestion) => {
    if (!pop) return;
    replaceRange(pop.from, pop.to, `@${d.word} `);
  };

  /** Turns picked [[Title]] links into links to that note before the capture is saved. */
  const withPickedLinks = (text: string) =>
    text.replace(/\[\[([^\[\]]+)\]\]/g, (whole, title: string) => {
      const id = pickedLinks.current.get(title.trim().toLowerCase());
      return id ? `[[node:${id}]]` : whole;
    });

  const submit = () => {
    if (!value.trim()) return;
    onCapture(withPickedLinks(value.trim()));
    pickedLinks.current.clear();
    setValue('');
    setHashState({ active: false, prefix: '', from: 0, to: 0 });
    setPop(null);
  };

  const dateResults = pop?.kind === 'date' ? suggestDates(pop.query) : [];
  const linkQuery = pop?.kind === 'link' ? pop.query.trim() : '';
  const canCreateLink = Boolean(
    linkQuery && !noteResults.some((n) => n.title.toLowerCase() === linkQuery.toLowerCase())
  );
  const popCount = pop?.kind === 'date' ? dateResults.length : noteResults.length + (canCreateLink ? 1 : 0);

  const checkHashTrigger = (val: string, cursor: number) => {
    const textBefore = val.slice(0, cursor);
    const match = textBefore.match(/(?:^|\s)#([a-zA-Z0-9_\-]*)$/);
    if (match) {
      const prefix = match[1];
      const hashPos = cursor - prefix.length - 1;
      setHashState({
        active: true,
        prefix,
        from: hashPos,
        to: cursor,
      });
      setActiveIndex(0);
    } else {
      setHashState({ active: false, prefix: '', from: 0, to: 0 });
    }
  };

  const getFilteredTags = () => {
    const cleanPrefix = (hashState.prefix || '').toLowerCase().trim();
    if (!cleanPrefix) return availableTags;
    return availableTags
      .filter((t) => t.name.toLowerCase().includes(cleanPrefix))
      .sort((a, b) => {
        const aStarts = a.name.toLowerCase().startsWith(cleanPrefix);
        const bStarts = b.name.toLowerCase().startsWith(cleanPrefix);
        if (aStarts && !bStarts) return -1;
        if (!aStarts && bStarts) return 1;
        return a.name.localeCompare(b.name);
      });
  };

  const handleSelectTag = (tagName: string) => {
    const { from, to } = hashState;
    const cleanName = tagName.trim().replace(/^#/, '');
    const before = value.slice(0, from);
    const after = value.slice(to);
    const hasSpaceBefore = from === 0 || /\s$/.test(before);
    const prefixStr = hasSpaceBefore ? '' : ' ';
    const newValue = `${before}${prefixStr}#${cleanName} ${after.trimStart()}`;
    setValue(newValue);
    setHashState({ active: false, prefix: '', from: 0, to: 0 });

    const newCursor = from + prefixStr.length + cleanName.length + 2; // '#' + cleanName + ' '
    setTimeout(() => {
      if (inputRef.current) {
        inputRef.current.focus();
        inputRef.current.setSelectionRange(newCursor, newCursor);
      }
    }, 10);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (pop && popCount > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (prev + 1) % popCount);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) => (prev - 1 + popCount) % popCount);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const i = Math.min(activeIndex, popCount - 1);
        if (pop.kind === 'date') pickDate(dateResults[i]);
        else if (i < noteResults.length) pickNote(noteResults[i]);
        else if (canCreateLink) pickNote({ title: linkQuery });
        return;
      }
    }
    if (pop && e.key === 'Escape') {
      e.preventDefault();
      setPop(null);
      return;
    }

    if (hashState.active) {
      const filtered = getFilteredTags();
      const prefix = hashState.prefix.trim();
      const canCreate = Boolean(
        prefix && !filtered.some((t) => t.name.toLowerCase() === prefix.toLowerCase())
      );
      const totalCount = filtered.length + (canCreate ? 1 : 0);

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (prev + 1) % Math.max(1, totalCount));
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) => (prev - 1 + totalCount) % Math.max(1, totalCount));
        return;
      }
      // The tag is already typed out in full: Enter captures the note instead of
      // only completing the tag, which would make people press Enter twice
      // and let the next note run into this one.
      const typedExactly =
        e.key === 'Enter' &&
        prefix &&
        activeIndex < filtered.length &&
        filtered[activeIndex].name.toLowerCase() === prefix.toLowerCase();
      if (typedExactly) {
        setHashState({ active: false, prefix: '', from: 0, to: 0 });
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        if (activeIndex < filtered.length) {
          handleSelectTag(filtered[activeIndex].name);
        } else if (canCreate) {
          handleSelectTag(prefix);
        }
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setHashState({ active: false, prefix: '', from: 0, to: 0 });
        return;
      }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    } else if (e.key === 'Escape') {
      inputRef.current?.blur();
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    const cursor = e.target.selectionStart ?? val.length;
    setValue(val);
    checkHashTrigger(val, cursor);
    checkPopTrigger(val, cursor);
  };

  const handleInsertTrigger = (trigger: string) => {
    const newVal = value ? `${value} ${trigger}` : trigger;
    setValue(newVal);
    if (trigger === '[[' || trigger === '@') {
      checkPopTrigger(newVal, newVal.length);
    }
    if (trigger === '#') {
      const cursor = newVal.length;
      setHashState({
        active: true,
        prefix: '',
        from: cursor - 1,
        to: cursor,
      });
      setActiveIndex(0);
    }
    inputRef.current?.focus();
  };

  const filteredTags = getFilteredTags();
  const currentPrefix = hashState.prefix.trim();
  const canCreate = Boolean(
    currentPrefix && !filteredTags.some((t) => t.name.toLowerCase() === currentPrefix.toLowerCase())
  );

  return (
    <div ref={containerRef} className={`relative @container ${className}`}>
      <div
        className="h-12 px-3 bg-[var(--bg-surface)] border border-[var(--border-strong)] hover:border-[var(--border-accent)] focus-within:border-[var(--accent)] rounded-[10px] flex items-center space-x-2 transition-colors duration-120"
      >
        <button
          type="button"
          aria-label="Add note"
          onClick={() => {
            if (value.trim()) {
              submit();
            } else {
              inputRef.current?.focus();
            }
          }}
          className="w-7 h-7 rounded-[6px] flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
        >
          <Plus className="w-4 h-4" strokeWidth={2} />
        </button>

        <input
          ref={inputRef}
          type="text"
          value={value}
          onChange={handleInputChange}
          onKeyDown={handleKeyDown}
          onSelect={(e) => {
            const el = e.currentTarget;
            if (el.selectionStart === el.selectionEnd) checkPopTrigger(el.value, el.selectionStart ?? el.value.length);
          }}
          aria-expanded={Boolean(pop) || hashState.active}
          placeholder={placeholder}
          className="flex-1 bg-transparent text-[14px] text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none"
        />

        {/* Triggers: # tag, [[ link, > field, @ date (hidden when the bar is too narrow to fit them) */}
        <div className="hidden @[560px]:flex shrink-0 whitespace-nowrap items-center space-x-1.5 select-none font-mono text-[11px] text-[var(--text-faint)]">
          <button
            type="button"
            onClick={() => handleInsertTrigger('#')}
            className="px-1.5 py-0.5 rounded-[4px] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
            title="Insert Tag trigger"
          >
            # tag
          </button>
          <button
            type="button"
            onClick={() => handleInsertTrigger('[[')}
            className="px-1.5 py-0.5 rounded-[4px] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
            title="Insert Reference trigger"
          >
            [[ link
          </button>
          <button
            type="button"
            onClick={() => handleInsertTrigger('>')}
            className="px-1.5 py-0.5 rounded-[4px] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
            title="Insert Field trigger"
          >
            &gt; field
          </button>
          <button
            type="button"
            onClick={() => handleInsertTrigger('@')}
            className="px-1.5 py-0.5 rounded-[4px] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
            title="Insert Date trigger"
          >
            @ date
          </button>
        </div>
      </div>

      {/* [[ link and @ date lists */}
      {pop && (pop.kind === 'date' ? dateResults.length > 0 : Boolean(searchNotes)) && (
        <div
          role="listbox"
          aria-label={pop.kind === 'link' ? 'Link a note' : 'Pick a date'}
          className="absolute z-50 left-3 top-full mt-1.5 w-80 bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-[10px] p-1.5 shadow-[var(--shadow-float)] font-sans text-[var(--text-primary)] select-none origin-top-left animate-in fade-in zoom-in-95 duration-100"
          onMouseDown={(e) => e.preventDefault()}
        >
          <div className="px-2 py-1 text-[12px] font-semibold text-[var(--text-faint)] border-b border-[var(--border-subtle)] mb-1 flex items-center justify-between">
            <span>{pop.kind === 'link' ? 'Link a note' : 'Date'}</span>
            {pop.query.trim() && (
              <span className="text-[var(--accent)] truncate max-w-[60%]">
                {pop.kind === 'link' ? `[[${pop.query.trim()}` : `@${pop.query.trim()}`}
              </span>
            )}
          </div>
          <div className="max-h-56 overflow-y-auto space-y-0.5">
            {pop.kind === 'date' &&
              dateResults.map((d, idx) => (
                <div
                  key={d.iso}
                  role="option"
                  aria-selected={idx === activeIndex}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => pickDate(d)}
                  className={`px-2.5 py-1.5 rounded-[6px] cursor-pointer flex items-center justify-between gap-3 text-[13px] transition-colors ${
                  idx === activeIndex
                    ? 'bg-[var(--bg-active)] text-[var(--text-primary)] ring-1 ring-[var(--accent)]/40'
                    : 'hover:bg-[var(--bg-hover)] text-[var(--text-secondary)]'
                }`}
                >
                  <span className="flex items-center gap-2 font-medium">
                    <CalendarDays className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                    {d.label}
                  </span>
                  <span className="text-[12px] text-[var(--text-muted)]">{d.detail}</span>
                </div>
              ))}

            {pop.kind === 'link' &&
              noteResults.map((n, idx) => (
                <div
                  key={n.id}
                  role="option"
                  aria-selected={idx === activeIndex}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => pickNote(n)}
                  className={`px-2.5 py-1.5 rounded-[6px] cursor-pointer flex items-center justify-between gap-3 text-[13px] transition-colors ${
                  idx === activeIndex
                    ? 'bg-[var(--bg-active)] text-[var(--text-primary)] ring-1 ring-[var(--accent)]/40'
                    : 'hover:bg-[var(--bg-hover)] text-[var(--text-secondary)]'
                }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <FileText className="w-3.5 h-3.5 shrink-0 text-[var(--text-muted)]" />
                    <span className="font-medium truncate">{n.title}</span>
                  </span>
                  {n.detail && <span className="text-[12px] text-[var(--text-muted)] shrink-0">{n.detail}</span>}
                </div>
              ))}

            {pop.kind === 'link' && canCreateLink && (
              <div
                role="option"
                aria-selected={activeIndex === noteResults.length}
                onMouseEnter={() => setActiveIndex(noteResults.length)}
                onClick={() => pickNote({ title: linkQuery })}
                className={`px-2.5 py-1.5 rounded-[6px] cursor-pointer flex items-center space-x-2 text-[13px] text-[var(--accent)] transition-colors ${
                  activeIndex === noteResults.length ? 'bg-[var(--bg-active)] ring-1 ring-[var(--accent)]/40' : 'hover:bg-[var(--bg-hover)]'
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span className="truncate">New note “{linkQuery}”</span>
              </div>
            )}

            {pop.kind === 'link' && noteResults.length === 0 && !canCreateLink && (
              <div className="px-2.5 py-2 text-[12px] text-[var(--text-faint)] text-center">Type to find a note</div>
            )}
          </div>
        </div>
      )}

      {/* Supertag Autocomplete Dropdown */}
      {hashState.active && (
        <div
          className="absolute z-50 left-3 top-full mt-1.5 w-64 bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-[10px] p-1.5 shadow-[var(--shadow-float)] font-sans text-[var(--text-primary)] select-none origin-top-left animate-in fade-in zoom-in-95 duration-100"
          onMouseDown={(e) => e.preventDefault()}
        >
          <div className="px-2 py-1 text-[12px] font-semibold text-[var(--text-faint)] border-b border-[var(--border-subtle)] mb-1 flex items-center justify-between">
            <span>Supertags</span>
            {currentPrefix && <span className="text-[var(--accent)]">#{currentPrefix}</span>}
          </div>
          <div className="max-h-48 overflow-y-auto space-y-0.5">
            {filteredTags.map((t, idx) => {
              const isSelected = idx === activeIndex;
              const color = t.color || 'var(--accent)';

              return (
                <div
                  key={t.id || t.name}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => handleSelectTag(t.name)}
                  className={`px-2.5 py-1.5 rounded-[6px] cursor-pointer flex items-center justify-between text-[13px] transition-colors ${
                    isSelected
                      ? 'bg-[var(--bg-active)] text-[var(--text-primary)] ring-1 ring-[var(--accent)]/40'
                      : 'hover:bg-[var(--bg-hover)] text-[var(--text-secondary)]'
                  }`}
                >
                  <div className="flex items-center space-x-2">
                    <div className="shrink-0 w-2.5 h-2.5 rounded-[2px]" style={{ backgroundColor: color }} />
                    <span className="font-medium">#{t.name}</span>
                  </div>
                  {t.fieldCount !== undefined && t.fieldCount > 0 && (
                    <span className="text-[11px] font-mono text-[var(--text-faint)]">
                      {t.fieldCount} {t.fieldCount === 1 ? 'field' : 'fields'}
                    </span>
                  )}
                </div>
              );
            })}

            {canCreate && (
              <div
                onMouseEnter={() => setActiveIndex(filteredTags.length)}
                onClick={() => handleSelectTag(currentPrefix)}
                className={`px-2.5 py-1.5 rounded-[6px] cursor-pointer flex items-center space-x-2 text-[13px] text-[var(--accent)] transition-colors ${
                  activeIndex === filteredTags.length
                    ? 'bg-[var(--bg-active)] ring-1 ring-[var(--accent)]/40'
                    : 'hover:bg-[var(--bg-hover)]'
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create #{currentPrefix}</span>
              </div>
            )}

            {filteredTags.length === 0 && !canCreate && (
              <div className="px-2.5 py-2 text-[12px] text-[var(--text-faint)] text-center">
                No matching supertags
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
