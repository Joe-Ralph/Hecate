import { formatDate, parseNaturalDate } from './natural';

export interface DateSuggestion {
  /** What the list shows first, e.g. "Tomorrow" or "Friday". */
  label: string;
  /** The date itself, e.g. "Tue 22 Dec". */
  detail: string;
  /** YYYY-MM-DD */
  iso: string;
  /** Word to type after @ that means this date ("tomorrow", "friday"), or the ISO date. */
  word: string;
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function detail(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

/**
 * Dates to offer after "@": today, tomorrow and the coming weekdays, narrowed
 * by what has been typed, plus whatever the typed words mean ("in 3 days",
 * "next friday", "2027-01-30").
 */
export function suggestDates(query: string, now: Date = new Date()): DateSuggestion[] {
  const q = query.trim().toLowerCase();
  const out: DateSuggestion[] = [];
  const add = (label: string, word: string) => {
    const iso = parseNaturalDate(word, now);
    if (iso && !out.some((o) => o.iso === iso)) out.push({ label, detail: detail(iso), iso, word });
  };

  add('Today', 'today');
  add('Tomorrow', 'tomorrow');
  // The next six days after tomorrow, by weekday name
  for (let i = 2; i <= 7; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    const name = WEEKDAYS[d.getDay()];
    add(cap(name), name);
  }
  add('Yesterday', 'yesterday');

  let list = q ? out.filter((o) => o.label.toLowerCase().startsWith(q) || o.word.startsWith(q)) : out.slice(0, 8);
  const typed = q ? parseNaturalDate(q, now) : null;
  if (typed && !list.some((o) => o.iso === typed)) {
    // One-word phrases ("friday") stay words; anything longer goes in as the date
    const word = /^[a-z]+$/.test(q) ? q : typed;
    list = [{ label: cap(q), detail: detail(typed), iso: typed, word }, ...list];
  }
  return list;
}

export { formatDate };
