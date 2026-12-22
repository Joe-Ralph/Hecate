import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Check, X } from 'lucide-react';
import { buildWeeklyReview, isoDay, mondayOf, WEEKLY_REVIEW_META, WeeklyReview, WeekItem, WeekPattern } from '@hecate/reflection';
import { useWorkspaceStore } from '../store/workspaceStore';
import { useDisplayText } from '../store/useDisplayText';

const DAY = 24 * 60 * 60 * 1000;

const shortDate = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};
const dayName = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' });
};
const rangeLabel = (startAt: number) => {
  const a = new Date(startAt);
  const b = new Date(a.getFullYear(), a.getMonth(), a.getDate() + 6);
  const sameMonth = a.getMonth() === b.getMonth();
  const left = sameMonth ? String(a.getDate()) : a.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  return `${left} to ${b.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;
};

interface Props {
  onOpenHistory: () => void;
  onOpenLearning: () => void;
}

/**
 * Weekly review (layout C): the days on the left, what the week came to in
 * the middle, patterns and what to carry over on the right. Built from notes
 * and tasks only.
 */
export const WeeklyReviewPage: React.FC<Props> = ({ onOpenHistory, onOpenLearning }) => {
  const store = useWorkspaceStore();
  const thisWeek = mondayOf(Date.now());
  const [weekStart, setWeekStart] = useState(thisWeek);
  const [review, setReview] = useState<WeeklyReview | null>(null);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [reviewedAt, setReviewedAt] = useState<number | null>(null);
  // Ticked items stay in the list (struck through) until the week changes
  const [carry, setCarry] = useState<{ week: number; items: WeekItem[] }>({ week: 0, items: [] });

  useEffect(() => {
    if (!review) return;
    setCarry((prev) => {
      if (prev.week !== review.startAt) return { week: review.startAt, items: review.carry };
      const fresh = new Map(review.carry.map((c) => [c.nodeId, c]));
      const kept = prev.items.map((c) => fresh.get(c.nodeId) ?? { ...c, done: true });
      const added = review.carry.filter((c) => !prev.items.some((p) => p.nodeId === c.nodeId));
      return { week: review.startAt, items: [...kept, ...added] };
    });
  }, [review]);

  useEffect(() => {
    if (!store.db) return;
    let alive = true;
    buildWeeklyReview(store.db.adapter as any, weekStart).then((r) => alive && setReview(r));
    store.db.settings.getSettings().then((s) => {
      if (!alive) return;
      const key = isoDay(weekStart);
      setReviewedAt(s.weeksReviewed?.[key] ?? null);
    });
    return () => {
      alive = false;
    };
  }, [store.db, store.version, weekStart]);

  const contents = useMemo(() => {
    if (!review) return [];
    return [
      ...review.days.flatMap((d) => d.items.map((i) => i.content)),
      ...review.sections.flatMap((s) => s.items.map((i) => i.content)),
      ...review.patterns.map((p) => ('content' in p ? p.content : '')),
      ...review.carry.map((c) => c.content),
      ...carry.items.map((c) => c.content),
    ];
  }, [review, carry]);
  const show = useDisplayText(contents);

  const openDay = async (iso: string) => {
    if (!store.db) return;
    const rows = await store.db.adapter.query<{ id: string }>(
      "SELECT id FROM node WHERE kind = 'day' AND content = ? AND deleted_at IS NULL LIMIT 1",
      [iso]
    );
    if (rows[0]) store.openNode(rows[0].id);
  };

  const makeTask = async (nodeId: string) => {
    if (!store.db) return;
    const tag = await store.db.tags.getTagByName('task');
    if (tag) await store.applyTag(nodeId, tag.id);
  };

  const markReviewed = async () => {
    if (!store.db || !review) return;
    const todayId = store.todayNodeId;
    const title = `Week ${review.week} review (${rangeLabel(review.startAt)})`;
    const key = isoDay(review.startAt);
    if (todayId) {
      // Saved on today as a note; the review leaves this note and its children out of its own counts
      const parent = await store.createNode({ parent_id: todayId, content: title });
      await store.db.adapter.execute('UPDATE node SET meta = ? WHERE id = ?', [
        JSON.stringify({ [WEEKLY_REVIEW_META]: key }),
        parent.id,
      ]);
      await store.createNode({ parent_id: parent.id, content: review.line });
      const open = carry.items.filter((x) => !x.done);
      if (open.length > 0) {
        const list = await store.createNode({ parent_id: parent.id, content: 'Carry into next week' });
        for (const c of open) await store.createNode({ parent_id: list.id, content: `[[node:${c.nodeId}]]` });
      }
    }
    const settings = await store.db.settings.getSettings();
    await store.db.settings.updateSettings({ weeksReviewed: { ...(settings.weeksReviewed || {}), [key]: Date.now() } });
    setReviewedAt(Date.now());
  };

  const DayLinks: React.FC<{ days: string[] }> = ({ days }) => (
    <>
      {days.map((iso, i) => (
        <React.Fragment key={iso}>
          {i > 0 && <span className="text-[var(--text-faint)]">, </span>}
          <button
            type="button"
            onClick={() => openDay(iso)}
            className="text-[var(--accent)] underline decoration-[var(--accent-decoration)] underline-offset-2 hover:decoration-[var(--accent)] cursor-pointer"
          >
            {shortDate(iso)}
          </button>
        </React.Fragment>
      ))}
    </>
  );

  const ItemText: React.FC<{ item: WeekItem }> = ({ item }) => (
    <button
      type="button"
      onClick={() => store.openNode(item.nodeId)}
      className={`text-left hover:underline underline-offset-2 cursor-pointer ${
        item.done ? 'text-[var(--text-muted)] line-through decoration-[var(--text-faint)]' : 'text-[var(--text-primary)]'
      }`}
    >
      {show(item.content) || 'Untitled'}
    </button>
  );

  const patternKey = (p: WeekPattern) => `${p.kind}:${'nodeId' in p ? p.nodeId : p.phrase}`;
  const patterns = (review?.patterns || []).filter((p) => !dismissed.has(patternKey(p)));
  const isEmpty = review && review.metrics.written === 0 && review.metrics.finished === 0;
  const total = review ? review.metrics.finished + review.metrics.stillOpen : 0;

  const weekButton = (offset: number) => {
    const start = weekStart + offset * 7 * DAY;
    const monday = mondayOf(start + DAY / 2);
    const disabled = monday > thisWeek;
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={() => setWeekStart(monday)}
        aria-label={offset < 0 ? 'Previous week' : 'Next week'}
        className="h-7 w-7 flex items-center justify-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-30 disabled:cursor-default disabled:hover:bg-transparent"
      >
        {offset < 0 ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
      </button>
    );
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[var(--bg-panel)] font-sans text-[var(--text-primary)]">
      {/* Header */}
      <div className="px-8 pt-6 pb-4 border-b border-[var(--border-subtle)] flex flex-wrap items-center gap-x-5 gap-y-3">
        <div className="flex items-center gap-3">
          <h1 className="text-[28px] font-semibold leading-[34px] tracking-[-0.01em]">Weekly review</h1>
          <span className="px-2 py-0.5 rounded-[var(--r-chip)] bg-[var(--bg-accent-soft)] text-[var(--accent)] text-[12px] font-medium">
            reflection
          </span>
        </div>
        <div className="flex items-center gap-1 px-1 py-0.5 bg-[var(--bg-segment)] border border-[var(--border-subtle)] rounded-[8px]">
          {weekButton(-1)}
          <span className="px-2 text-[13px] font-medium tabular-nums" aria-live="polite">
            {review ? `Week ${review.week} · ${rangeLabel(review.startAt)}` : '…'}
          </span>
          {weekButton(1)}
        </div>
        <div className="flex items-center gap-3 text-[12px] text-[var(--text-muted)]">
          <button type="button" onClick={onOpenHistory} className="hover:text-[var(--text-primary)] cursor-pointer">
            History
          </button>
          <button type="button" onClick={onOpenLearning} className="hover:text-[var(--text-primary)] cursor-pointer">
            Learning
          </button>
        </div>
        <div className="ml-auto">
          {reviewedAt ? (
            <span className="inline-flex items-center gap-1.5 h-9 px-3 text-[13px] text-[var(--success)]">
              <Check className="w-4 h-4" /> Reviewed {new Date(reviewedAt).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}
            </span>
          ) : (
            <button
              type="button"
              onClick={markReviewed}
              disabled={!review || Boolean(isEmpty)}
              title="Saves this review as a note on today"
              className="h-9 px-4 rounded-[var(--r-btn)] bg-[var(--accent)] text-[var(--on-accent)] text-[13px] font-medium hover:bg-[var(--accent-hover)] cursor-pointer disabled:opacity-40 disabled:cursor-default transition-colors"
            >
              Mark week reviewed
            </button>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[250px_1fr] xl:grid-cols-[250px_1fr_320px] overflow-y-auto lg:overflow-hidden">
        {/* Your week */}
        <aside className="lg:overflow-y-auto border-b lg:border-b-0 lg:border-r border-[var(--border-subtle)] px-4 py-5">
          <div className="px-2 pb-2 text-[12px] font-semibold text-[var(--text-muted)]">Your week</div>
          <ol className="space-y-0.5">
            {review?.days.map((d) => {
              const future = new Date(d.iso + 'T00:00:00').getTime() > Date.now();
              const dot =
                d.finished > 0 ? 'bg-[var(--green)]' : d.written > 0 ? 'bg-[var(--text-faint)]' : null;
              return (
                <li key={d.iso}>
                  <button
                    type="button"
                    onClick={() => openDay(d.iso)}
                    className="w-full text-left px-2 py-2 rounded-[var(--r-row)] hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    <div className="flex items-center gap-2 text-[13px] font-medium">
                      {dayName(d.iso)}
                      {dot && <span className={`shrink-0 w-1.5 h-1.5 rounded-full ${dot}`} aria-hidden />}
                    </div>
                    <div className="text-[12px] leading-[18px] text-[var(--text-tertiary)] line-clamp-2">
                      {d.items.length > 0
                        ? d.items.map((i) => (i.doneIso === d.iso ? `Finished ${show(i.content)}` : show(i.content))).join(' · ')
                        : future
                        ? ''
                        : 'Nothing logged'}
                    </div>
                  </button>
                </li>
              );
            })}
          </ol>
          <div className="px-2 pt-4 flex gap-3 text-[11px] text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1"><span className="shrink-0 w-1.5 h-1.5 rounded-full bg-[var(--green)]" /> finished something</span>
            <span className="inline-flex items-center gap-1"><span className="shrink-0 w-1.5 h-1.5 rounded-full bg-[var(--text-faint)]" /> notes only</span>
          </div>
        </aside>

        {/* The week */}
        <main className="lg:overflow-y-auto px-8 py-6">
          {review && (
            <div key={review.startAt} className="max-w-[720px] animate-in fade-in rise-in">
              <p className="text-[20px] leading-[30px] font-medium">{review.line}</p>
              <p className="mt-1 text-[13px] text-[var(--text-muted)]">
                {total > 0 && (
                  <>
                    <b className="text-[var(--text-primary)]">{review.metrics.finished}</b> of {total} tasks done ·{' '}
                  </>
                )}
                <b className="text-[var(--text-primary)]">{review.metrics.written}</b> {review.metrics.written === 1 ? 'note' : 'notes'} written ·{' '}
                <b className="text-[var(--text-primary)]">{review.metrics.activeDays}</b> of 7 days active
              </p>

              {isEmpty ? (
                <div className="mt-8 p-5 rounded-[var(--r-card)] border border-dashed border-[var(--border)] text-[13px] text-[var(--text-muted)]">
                  Nothing was written or finished this week. Notes you capture show up here by the day they were written.
                </div>
              ) : (
                <div className="mt-6 space-y-6">
                  {review.sections.map((s) => (
                    <section key={s.title}>
                      <h2 className="flex items-center gap-2 text-[15px] font-semibold">
                        <span className="shrink-0 w-2 h-2 rounded-full border-[1.5px] border-[var(--text-muted)]" aria-hidden />
                        {s.tag ? `#${s.tag}` : s.title}
                      </h2>
                      <ul className="mt-2 ml-1 space-y-1.5">
                        {s.items.map((item) => (
                          <li key={item.nodeId} className="flex gap-2.5 text-[14px] leading-[22px]">
                            <span className="mt-[9px] w-1 h-1 rounded-full bg-[var(--text-faint)] shrink-0" aria-hidden />
                            <span>
                              <ItemText item={item} />
                              {(item.doneIso || item.writtenIso) && (
                                <span className="text-[13px] text-[var(--text-muted)]">
                                  {' · '}
                                  {item.doneIso ? 'done ' : ''}
                                  <DayLinks days={[(item.doneIso || item.writtenIso)!]} />
                                </span>
                              )}
                            </span>
                          </li>
                        ))}
                        {s.more > 0 && (
                          <li className="ml-3.5 text-[12px] text-[var(--text-muted)]">and {s.more} more</li>
                        )}
                      </ul>
                    </section>
                  ))}
                </div>
              )}
            </div>
          )}
        </main>

        {/* Patterns and carry over */}
        <aside className="lg:col-span-2 xl:col-span-1 lg:overflow-y-auto border-t xl:border-t-0 xl:border-l border-[var(--border-subtle)] px-5 py-5">
          <div className="pb-2 text-[12px] font-semibold text-[var(--text-muted)]">Patterns</div>
          <div className="space-y-2.5">
            {patterns.length === 0 && (
              <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                Nothing repeats yet. A pattern shows once something comes up on three different days, or a task sits untouched.
              </p>
            )}
            {patterns.map((p) => (
              <div
                key={patternKey(p)}
                className="relative p-3.5 pr-8 rounded-[var(--r-card)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[13px] leading-[20px] animate-in fade-in"
              >
                <button
                  type="button"
                  aria-label="Dismiss"
                  onClick={() => setDismissed(new Set([...dismissed, patternKey(p)]))}
                  className="absolute top-2.5 right-2.5 p-0.5 rounded text-[var(--text-faint)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
                {p.kind === 'left_open' && (
                  <>
                    <b className="text-[var(--accent)]">Left open:</b> you added “{show(p.content)}” on{' '}
                    <DayLinks days={[p.sinceIso]} /> and haven't come back to it.{' '}
                    <button type="button" onClick={() => store.openNode(p.nodeId)} className="text-[var(--accent)] underline underline-offset-2 cursor-pointer">
                      Open it
                    </button>
                  </>
                )}
                {p.kind === 'not_a_task' && (
                  <>
                    <b className="text-[var(--accent)]">Reads like a to-do:</b> “{show(p.content)}” from{' '}
                    <DayLinks days={[p.dayIso]} /> isn't a task yet.{' '}
                    <button type="button" onClick={() => makeTask(p.nodeId)} className="text-[var(--accent)] underline underline-offset-2 cursor-pointer">
                      Make it a task
                    </button>
                  </>
                )}
                {p.kind === 'keeps_coming_up' && (
                  <>
                    <b className="text-[var(--accent)]">Keeps coming up:</b> {p.phrase} showed up on {p.days.length} days,{' '}
                    <DayLinks days={p.days} />.
                  </>
                )}
              </div>
            ))}
          </div>

          <div className="pt-6 pb-2 text-[12px] font-semibold text-[var(--text-muted)]">Carry into next week</div>
          {review && carry.items.length === 0 ? (
            <p className="text-[12px] text-[var(--text-muted)]">No open tasks to carry over.</p>
          ) : (
            <ul className="space-y-1">
              {carry.items.map((c) => (
                <li key={c.nodeId} className="flex items-start gap-2.5 text-[13px] leading-[20px] py-0.5">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={c.done}
                    aria-label={`Mark ${show(c.content)} done`}
                    onClick={() => store.toggleDone(c.nodeId)}
                    className={`mt-0.5 w-4 h-4 shrink-0 rounded-[var(--r-checkbox)] border flex items-center justify-center cursor-pointer ${
                      c.done ? 'bg-[var(--green)] border-[var(--green)]' : 'border-[var(--border-strong)] hover:border-[var(--accent)]'
                    }`}
                  >
                    {c.done && <Check className="w-3 h-3 text-[var(--bg-panel)]" strokeWidth={3} />}
                  </button>
                  <ItemText item={c} />
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </div>
  );
};
