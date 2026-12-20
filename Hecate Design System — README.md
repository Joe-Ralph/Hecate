# Hecate Design System

*Version 2.0 · December 2026 · Source of truth for how every Hecate screen, page and component looks and behaves. Replaces version 1.0 (warm dark with violet).*

The look has two parts that always go together:

- **Panels** (the layout and the light theme): a cool grey desk, white panels side by side, one teal accent.
- **Console** (the dark theme and the suggestion queue): graphite surfaces, one amber accent, monospace metadata, keyboard first.

Both themes share every layout, size, radius and component. Only colours change. Anything you build must work in both without extra code.

Code reference: `apps/web/src/index.css` (tokens), `packages/ui/src/tokens.ts` (the same values for TypeScript), `apps/web/src/components/Panel.tsx`, `packages/ui/src/coach/CoachQueue.tsx`, `apps/web/src/pages/GraphPage.tsx` (toolbar).

---

## 1. Principles

1. **Notes are the work.** Panels hold notes. Everything else (suggestions, graph controls, status) sits around the panels and never covers writing.
2. **One accent per theme.** Teal `#0b5f6b` in light, amber `#f0a23b` in dark. The accent marks the one thing to act on: the primary button, the focused row bar, the active suggestion, links. If two things on screen are accent coloured and only one is the next step, one of them is wrong.
3. **Structure by panels, not by lines.** Group with a panel (white card on the grey desk) before you reach for a divider. Inside a panel, use space first and a hairline only where rows need separating.
4. **Sans for words, mono for numbers and keys.** Public Sans for everything a person reads as language. JetBrains Mono only for metadata: counts, times, dates, durations, paths in breadcrumbs, keyboard keys.
5. **Sentence case everywhere.** No uppercase labels, no letter-spaced captions. Uppercase is allowed only inside `<kbd>` keys.
6. **Every action has a key, every key has a visible hint.** The queue shows its keys; buttons with shortcuts say so in their `title`.
7. **Say where things came from.** A suggestion names the note it came from; an auto-created task says "from your note" with Undo.
8. **Quiet motion.** Motion only explains a change: something opened, moved or finished. Fast (120 to 240 ms), ease-out, no bounces, no loops, and none at all for keyboard shortcuts or anything done many times a minute.

---

## 2. Tokens

All colours are CSS variables on `:root` (dark) and `:root[data-theme='light']` (light). **Never write a hex value in a component.** If a colour you need is missing, add a token to both themes in `index.css` (and `tokens.ts` if TypeScript needs it) first.

### 2.1 Colour

| Token | Light (Panels) | Dark (Console) | Use |
| --- | --- | --- | --- |
| `--bg-app` | `#e9ecee` | `#0b0c0c` | The desk behind panels, sidebar background |
| `--bg-panel` | `#ffffff` | `#141615` | Panels, the queue, any card on the desk |
| `--bg-surface` | `#ffffff` | `#181a19` | Menus, popovers, dialogs, toasts, legend |
| `--bg-raised` | `#f2f4f5` | `#1c1e1d` | Inputs, the active queue item, wells inside a panel |
| `--bg-hover` | `#eef1f3` | `#202321` | Row and button hover, focused row |
| `--bg-active` | `#e3e7ea` | `#262927` | Pressed state, collapsed-bullet halo |
| `--bg-track` | `#eef1f3` | `#181a19` | Segmented control track |
| `--border-subtle` | `#dde2e6` | `#2a2d2b` | Panel edges, hairlines between rows |
| `--border-strong` | `#cdd3d8` | `#3a3e3b` | Input and secondary button borders |
| `--text-primary` | `#15191d` | `#e7e5df` | Titles, note text |
| `--text-secondary` | `#2c333a` | `#cfccc5` | Child notes, field values |
| `--text-tertiary` | `#3d464f` | `#b8b5ad` | Secondary buttons, quiet actions |
| `--text-muted` | `#5b6570` | `#8c8981` | Labels, reasons, metadata |
| `--text-faint` | `#6e7883` | `#858279` | Placeholders, key hints, counts |
| `--accent` | `#0b5f6b` | `#f0a23b` | Primary action, focus, links, active item |
| `--accent-hover` | `#06434c` | `#ffc170` | Hover on accent fills |
| `--on-accent` | `#ffffff` | `#111312` | Text on an accent fill |
| `--bg-accent-dim` / `--bg-accent-soft` | `#e3f0f1` / `#d5e9eb` | `#2a2113` / `#33281a` | Tinted backgrounds for selected or highlighted items |
| `--border-accent` | `#8cc0c6` | `#6b4f22` | Hover border on inputs and secondary buttons |
| `--green` / `--green-dim` | `#2e7d4f` / `#e6f2ea` | `#7fc48a` / `#1a2a1e` | Done, success |
| `--red` / `--red-dim` | `#b3261e` / `#fbe9e7` | `#e8856a` / `#2a1c18` | Overdue, delete, errors |
| `--blue` | `#2f5fa7` | `#8db8e8` | People, projects |
| `--gold` | `#8a4a10` | `#e2b866` | Books, warnings |
| `--shadow-float` | soft grey | deep black | Only for floating layers (menus, dialogs, toasts, legend) |

**Supertag colours** are their own tokens so a tag reads the same everywhere (chips, graph, legend):

| Tag | Text token | Background token |
| --- | --- | --- |
| `#task` (and `#habit`) | `--tag-task-text` | `--tag-task-bg` |
| `#book` (and `#goal`) | `--tag-book-text` | `--tag-book-bg` |
| `#person` | `--tag-person-text` | `--tag-person-bg` |
| `#project` | `--blue` | `--bg-accent-dim` |
| `#meeting` | `--red` | `--red-dim` |
| any other tag | `--accent` | `--bg-accent-soft` |

**Graph canvas:** `--graph-bg`, `--graph-edge`, `--graph-node` (untagged notes), `--graph-ring`, and one node colour per tag group. The canvas reads them with `getComputedStyle` on every paint and repaints when `data-theme` changes. The canvas and the legend both map tags through `GRAPH_TAG_VARS` in `GraphPage.tsx`, so a dot in the legend is always the colour of its nodes.

Node colours are separate from the tag chip text colours: chip text has to pass 4.5:1 as text, so in light mode it is dark, and dark dots on a light canvas looked heavy and muddy. Graph nodes only need 3:1 as graphics, which leaves room for lighter, cleaner hues.

| Token | Tags | Light | Dark |
|---|---|---|---|
| `--graph-task` | task, habit | `#3a9a5b` | `#7fc48a` |
| `--graph-book` | book, goal | `#b97a12` | `#e2b866` |
| `--graph-person` | person | `#3f78d0` | `#8db8e8` |
| `--graph-project` | project | `#3f78d0` | `#8db8e8` |
| `--graph-meeting` | meeting | `#d4573f` | `#e8856a` |
| `--graph-idea` | idea | `#8a5ac8` | `#f0a23b` |
| `--graph-day` | day notes | `#16808c` | `#f0a23b` |
| `--graph-node` | everything else | `#98a1ab` | `#8c8981` |
| `--graph-ring` | outline around each node | `#f7f8f9` | none |

Every light node colour is at least 3:1 against `--graph-bg` (`#f7f8f9`); untagged grey sits lower on purpose so tagged notes stand out. Light mode draws a 1.5 px `--graph-ring` outline so nodes separate from the edges behind them. A new supertag group gets a `--graph-*` token in both themes, an entry in `GRAPH_TAG_VARS`, and a row here.

**Contrast:** text tokens pass 4.5:1 on `--bg-panel` and `--bg-app` in both themes. For text a person must read on `--bg-raised`, use `--text-muted`, not `--text-faint`. Colours that must be told apart also differ in lightness, never hue alone.

### 2.2 Typography

Fonts: **Public Sans** (`font-sans`) and **JetBrains Mono** (`font-mono`). Tailwind's `font-sans` and `font-mono` are mapped to them with `@theme` in `index.css`; use the classes, never a font name in a component.

| Role | Size / line | Weight | Font | Example |
| --- | --- | --- | --- | --- |
| Panel title | 28 / 36, tracking −0.02em | 700 | sans | Today's date, a node title |
| Section heading in a page | 18 / 26 | 700 | sans | "Open tasks" |
| Note text, top level | 16 / 26 | 400 | sans | Outline rows at depth 0 |
| Note text, children | 15 / 24 | 400 | sans | `--text-secondary` |
| Item title (queue, list) | 14 / 20 | 500 | sans | "Walk after lunch" |
| UI text, buttons, menu items | 13 / 20 | 500 buttons, 400 text | sans | |
| Secondary text, reasons | 12 / 18 | 400 | sans | `--text-muted` |
| Group label (sidebar, menu section) | 12 / 18 | 600 | sans | "Supertags", "Pinned" |
| Supertag chip | 12 | 600 | sans | `#task` |
| Metadata, counts, breadcrumbs, durations | 11 / 18 | 400 | mono | `Calendar / 2026 / Week 51`, `5 min`, `sun 20` |
| Keyboard key | 11 | 500 | mono | `Ctrl K`, `enter` |

Don't: use mono for sentences, labels or headings; use sizes outside this table; go below 11 px; letter-space small text.

### 2.3 Spacing, radius, elevation

- **Spacing (px):** 2, 4, 6, 8, 10, 12, 16, 20, 24, 28, 32. Panel gutters **10** (`gap-2.5`). Panel padding **24 to 28** horizontally (`px-6`, `px-7`), **24** top.
- **Radius:** checkbox and chip **4** · row, button, segmented item **6** · input, segmented track **8** · panel, queue, menu, dialog, toast, legend **10**. Nothing rounder than 10 except circular icon buttons and bullets.
- **Borders first.** Panels and the queue have a 1 px `--border-subtle` edge. `--shadow-float` only on things floating above content: menus, popovers, dialogs, toasts, the graph legend and hint card. Panels and rows never have a shadow.

### 2.4 Layout constants

| Element | Size |
| --- | --- |
| Sidebar | 232 px (56 px collapsed), on `--bg-app`, no border |
| Command bar | 36 px tall, max 520 px wide, centred above the panels |
| Theme switch | 36 × 36 px, right end of the command bar row |
| Panel header | 48 px |
| Panel content | max 760 px wide, centred when the panel is wider |
| Panels | up to 3 side by side, 10 px apart, equal width |
| Suggestion queue | about 76 px tall, full width under the panels |
| Status bar | 28 px, transparent, under the queue |

### 2.5 Motion

Hecate is a productivity tool, so motion follows the restraint of fast work apps: it shows what changed and gets out of the way. The project ships the `design-motion-principles` skill in `.claude/skills/`: use its Create mode for new motion and its Audit mode before a release, weighted Emil Kowalski first, Jakub Krehel second.

**Tokens** (`index.css`): `--ease-out` `cubic-bezier(0.23, 1, 0.32, 1)` for anything arriving, `--ease-in-out` `cubic-bezier(0.77, 0, 0.175, 1)` for things changing in place, `--motion-fast` 120 ms, `--motion-base` 160 ms, `--motion-slow` 240 ms.

| Interaction | Motion | Duration | How |
| --- | --- | --- | --- |
| Hover and focus colour | colour only | 120 ms | `transition-colors duration-120` |
| Menu, popover, date picker | fade, scale from 0.96, from the trigger's corner | 100 to 120 ms | `origin-top-left animate-in fade-in zoom-in-95 duration-100` |
| Dialog opened by a click | fade, scale from 0.96 | 120 to 140 ms | `animate-in fade-in zoom-in-95 duration-120` |
| Command bar, shortcuts sheet (keyboard) | none | 0 | keyboard actions never animate |
| Side panel opens | fade, 8 px slide from the right | 180 ms | Motion `AnimatePresence` in `App.tsx` |
| Side panel closes | fade | 120 ms | exits are quicker and smaller than entries |
| Panel view switch | fade | 120 ms | `animate-in fade-in` keyed on the view |
| Outline expand and collapse | none | 0 | done hundreds of times a day |
| Task done | row to 50% opacity, struck through | 240 ms | `transition-opacity` |
| Suggestion card arrives | fade, 4 px rise | 140 ms | `animate-in fade-in rise-in` |
| Undo note | fade, 8 px rise; leaves with fade | 200 / 120 ms | Motion `AnimatePresence` |
| Card dragged | source to 40% opacity, target column highlights, card settles with a fade on drop | 120 ms | `CardsView` |
| Graph Fit | camera glides | 320 ms, ease-out cubic | `moveCamera` in `GraphPage`; any pan or zoom stops it |

**Rules:** animate `transform` and `opacity` only (a progress bar's width is the one exception). Never start a scale below 0.9. No looping pulses or spinners except while something is actually loading or refreshing. Use custom curves, never bare `ease`. Every animation respects `prefers-reduced-motion`: the global rule in `index.css` covers CSS, `MotionConfig reducedMotion="user"` covers Motion, and the graph camera checks the media query itself.

### 2.6 Focus and accessibility

- Focus ring: 2 px `--accent` outline with 2 px offset on every interactive element (global `:focus-visible`). Never remove it. In the queue the offset is −2 px so it stays inside the item.
- Real `<button>`, `<a>`, `<input>`, `<label>`. No click handlers on `div` or `span`.
- Icon-only buttons need `aria-label` and `title`. Toggles use `aria-pressed`; menu triggers use `aria-expanded`.
- Touch targets 44 px on touch devices; desktop controls 28 to 36 px.
- WCAG 2.1 AA in both themes.

---

## 3. App shell

```
┌ sidebar (desk) ┬──────── command bar ───────────────── [theme] ┐
│ H Hecate       │ ┌ panel ─────────────┐ ┌ panel ─────────────┐ │
│ Today          │ │ breadcrumb   views │ │ breadcrumb   views │ │
│ Library        │ │ Title              │ │ Title              │ │
│ Calendar       │ │ • outline          │ │ fields             │ │
│ Graph          │ │ • outline          │ │ • outline          │ │
│ Reflections    │ └────────────────────┘ └────────────────────┘ │
│ …              │ ┌ suggestion queue ───────────────────────────┐│
│ Settings       │ │ Suggested │ 1 · now │ 2 │ 3 │ keys          ││
│                │ └─────────────────────────────────────────────┘│
│                │ status bar                                     │
└────────────────┴────────────────────────────────────────────────┘
```

- The desk (`--bg-app`) fills the window. The sidebar sits on it.
- Pages that are not panels (Today home, Library, Calendar, Graph, Reflections, Trash, Settings) render inside **one** panel card that the shell adds (`bg-[var(--bg-panel)] rounded-[10px] border border-[var(--border-subtle)]`). The page's own root has no background colour.
- In panels mode each panel is its own card; the shell adds the 10 px gap.
- `Cmd/Ctrl+\` collapses the sidebar to a 56 px icon strip. `Cmd/Ctrl+Shift+\` collapses the queue to a 36 px bar.

---

## 4. Components

Copy these classes; don't invent near-variants.

### 4.1 Buttons

| Kind | When | Classes |
| --- | --- | --- |
| Primary | The one next step in a view | `h-8 px-3 rounded-[6px] bg-[var(--accent)] text-[var(--on-accent)] text-[13px] font-medium hover:bg-[var(--accent-hover)]` |
| Secondary | Other actions | `h-8 px-3 rounded-[6px] border border-[var(--border-strong)] text-[var(--text-primary)] text-[13px] font-medium hover:bg-[var(--bg-hover)]` |
| Quiet | Inline actions in lists (Later, Too big) | `h-7 px-2 rounded-[6px] text-[var(--text-tertiary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]` |
| Danger | Delete, permanent actions | Secondary shape with `text-[var(--red)]`; a `--red` fill with `--on-accent` text only inside a confirm dialog |
| Icon | Close, collapse, refresh | `w-7 h-7` or `w-8 h-8`, `rounded-[6px]`, `text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]`, 14 to 16 px Lucide icon, stroke 2 |

Labels are verbs in sentence case ("Reset layout", not "REINITIALIZE"). Disabled: `opacity-40 cursor-default` and a `title` that says why.

### 4.2 Segmented control (view switchers, graph tools)

- Track: `flex items-center bg-[var(--bg-track)] border border-[var(--border-subtle)] rounded-[8px] p-0.5`.
- Item: `px-2.5 py-1 rounded-[6px] flex items-center gap-1.5 text-[12px] font-medium`, 14 px icon.
- Selected or pressed: `bg-[var(--bg-panel)] text-[var(--text-primary)] shadow-[0_0_0_1px_var(--border-subtle)]`. Others: `text-[var(--text-muted)] hover:text-[var(--text-primary)]`.
- Text labels hide below `lg` (`hidden lg:inline`); the icon and `title` stay.

### 4.3 Inputs

- Text field: `h-8 px-2.5 rounded-[8px] bg-[var(--bg-raised)] border border-[var(--border-subtle)] text-[13px] placeholder-[var(--text-faint)] focus:outline-none focus:border-[var(--accent)]`.
- Search field: 14 px Search icon at `left-2.5`, input `pl-8`.
- Always a `<label>`, visible or `sr-only`. Placeholders are short and plain ("Find a note").
- Select: same box as a text field. Checkbox: the `Checkbox` component.

### 4.4 Panel

- Card: `bg-[var(--bg-panel)] rounded-[10px] border border-[var(--border-subtle)]`.
- Header, 48 px, `px-5 border-b border-[var(--border-subtle)]`: breadcrumb left (13 px; ancestors `--text-muted`, current `font-medium`; 14 px chevron separators), then the view segmented control, pin and close icon buttons.
- Body `px-7 py-6`, content max 760 px. Title 28/36 bold, a one-line count in 13 px `--text-muted`, then the outline.
- A date path goes above the title in 11 px mono `--text-muted`: `Calendar / 2026 / Week 51`.

### 4.5 Outline row

- Row: `flex items-start py-1 px-2 rounded-[6px] hover:bg-[var(--bg-hover)]`.
- Focused (being edited): `bg-[var(--bg-hover)] shadow-[inset_2px_0_0_var(--accent)]`. This accent bar is how Hecate shows where you are; don't use rings on rows.
- Selected (multi-select): `bg-[var(--bg-accent-soft)]`.
- Controls column: chevron, bullet, checkbox (tasks only).
- Bullets: leaf 6 px dot `--text-faint`; open parent 9 px ring `--text-muted`; collapsed parent 7 px dot with a 4 px `--bg-active` halo. Hover turns the bullet `--accent`.
- **Row meta on the right**, in this order: supertag chips, then the due date in 11 px mono (`sun 20`), `--red` when overdue and not done. Tags never go on their own line under the text.
- Fields sit under the row text as field pills (`FieldRow`).
- Done: line-through, `--text-muted`, 50% opacity.

### 4.6 Supertag chip

`h-[20px] px-1.5 rounded-[4px] text-[12px] font-semibold`, colours from the tag tokens, label `#name`. Click opens the tag menu (anchored right); Cmd/Ctrl-click lists instances.

### 4.7 References and links

Inline references: `--accent` text with a 1.5 px `--accent-decoration` underline, or `ReferenceChip`. People use `--blue`. Plain links: `--accent`, underline on hover.

### 4.8 Suggestion queue (Console)

The coach is a strip under the panels, not a side rail.

- A panel-style card, `flex flex-wrap`, columns split by `border-l border-[var(--border-subtle)]`.
- Left column (136 px): "Suggested" label, "`n` for today" in mono, refresh and collapse icon buttons.
- Up to **three** items, equal width, min 220 px. Each item: 11 px mono meta line with the slot (`1 · now` in `--accent` for the active one, then `2`, `3`) and the duration on the right (`15 min`); title 14 px medium, one line; reason 12 px `--text-muted`, one line; actions Start (primary on the active item, secondary on the others), Later, Too big, Not for me, Note (opens the source note beside).
- Active item background `--bg-raised`.
- Right column (208 px, from `xl`): key hints in mono, keys in `--text-primary`, words in `--text-muted`: `enter start · d done · l later · b too big · x not for me · ? why · z undo`, then a "Week in review" link.
- Keys work while focus is in the queue; arrow keys move between items.
- Undo: toast above the queue for 5 s with an accent "Undo (5s)" button.
- Empty: "Nothing suggested right now. New ones come from what you write."

New coach surfaces reuse this anatomy: numbered item, mono meta line, title, reason, verb buttons, visible keys.

### 4.9 Command bar and palette

Command bar: `h-9 max-w-[520px] rounded-[8px] bg-[var(--bg-raised)] border border-[var(--border-strong)]`, a mono `>` in `--accent`, "Search, jump to a note or run a command", `Ctrl K` on the right. The palette (Omnibar) is a floating layer: `--bg-surface`, radius 10, `--shadow-float`.

### 4.10 Menus, popovers, dialogs, toasts

- Surface: `bg-[var(--bg-surface)] border border-[var(--border-strong)] rounded-[10px] shadow-[var(--shadow-float)] p-1.5`.
- Menu item: `px-2.5 py-2 rounded-[6px] hover:bg-[var(--bg-hover)]`; title 13 px `--text-primary`, optional second line 12 px `--text-muted`.
- Group label inside a menu: 12 px semibold `--text-muted`.
- Close on outside click and `Esc`. Anchor to the trigger's right edge when the trigger is on the right of the screen.
- Dialogs: 400 to 560 px wide, title 15 to 16 px semibold, body 13 px `--text-muted`, buttons right-aligned (secondary, then primary or danger). Backdrop `bg-black/60`.
- Toasts: bottom centre above the queue, `--bg-panel`, one short sentence and at most one button.

### 4.11 Sidebar

- On the desk, no background of its own, no border.
- Logo: 22 px `--text-primary` tile with a bold "H" in `--bg-app`, then "Hecate" 14 px semibold.
- Nav item: `h-8 px-2.5 rounded-[6px] text-[13px] font-medium`, 16 px icon in `--text-muted`, optional key hint in 11 px mono `--text-faint`. Selected: `bg-[var(--bg-panel)] font-semibold shadow-[0_0_0_1px_var(--border-subtle)]`.
- Group labels (Pinned, Recent, Supertags): 12 px semibold `--text-muted`.
- Counts: 11 px mono `--text-faint`, right-aligned.

### 4.12 Status bar

28 px, transparent, 11 px mono `--text-faint`, 12 px icons in `--text-muted`. Left: where data lives and whether it's saved. Right: coach state. On a write failure it turns `--red` and offers Retry.

### 4.13 Graph view

- Toolbar is a panel header: breadcrumb "Workspace › Graph" and a mono stat line ("350 notes · 591 links · community view"), then a segmented control (Focus, Fit, Reset layout), a Samples menu, and a search field.
- Canvas `--graph-bg`; nodes by the `--graph-*` node tokens (section 2.1); edges `--graph-edge` at low opacity; the selected node and its edges `--accent`.
- Overlays (legend, hints) are floating cards: `--bg-surface`, border, radius 10, `--shadow-float`, 12 px sans text.
- Hover card: kind in 11 px mono, title 14 px medium, tag chips, "`n` links · double-click to open" in 12 px `--text-muted`.

### 4.14 Table, cards, calendar views

- Table: header 12 px semibold `--text-muted`, sentence case; rows 14 px with `--border-subtle` hairlines; hover `--bg-hover`; dates and numbers in mono.
- Cards: bordered, radius 10, no shadow.
- Calendar: today has an accent ring; days with done tasks are tinted `--green-dim`.

---

## 5. Building a new page or component

1. **Start from the shell.** A new screen is either a panel kind (it gets a card from `Panel.tsx`) or a full page (the shell wraps it in one card). Its own root has no background colour.
2. **Header first.** Use the 48 px panel header: breadcrumb left; tools right in this order: segmented control, menus, search.
3. **Reuse `packages/ui`**: Checkbox, TagChip, ReferenceChip, FieldRow, CaptureBar, DatePicker, Omnibar, TableView, CardsView, CalendarView, CoachQueue. Make a new component only when none fits; put it in `packages/ui` and use tokens only.
4. **Tokens only.** No hex, `rgb()`, Tailwind palette colours (`text-blue-500`) or named colours in components. The only exception is a fallback passed to `getComputedStyle` for canvas drawing. No new font sizes, radii or shadows.
5. **Words:** sentence case; verbs on buttons; short plain placeholders; numbers and keys in mono; no uppercase; no "AI" in labels; no exclamation marks.
6. **Check both themes** with the sun/moon button beside the command bar, at 1440 × 900 and at 1100 px wide, and with the keyboard only.
7. **Design every state:** empty, loading (skeleton rows at 60% opacity, never a full-page spinner), error (inline message with Retry), overflow (long titles `truncate`; buttons never wrap).

### Do and don't

| Do | Don't |
| --- | --- |
| One accent-filled button per view | Several accent fills, or accent used as decoration |
| "Reset layout" | "REINITIALIZE" |
| Mono for `5 min`, `sun 20`, `Ctrl K` | Mono for headings, labels or sentences |
| Group with panels and space | Stacked borders, left-border accent cards, gradients, glows |
| Lucide icons, 14 to 16 px, stroke 2, one colour | Emoji, multicolour icons, sparkles for "smart" features |
| `var(--…)` tokens | Hex values, palette colours, `bg-black/…` outside dialog backdrops |
| Shadows only on floating layers | Shadows on panels or rows |
| Tags and due date at the end of a row | Tags on a line of their own |
| Name the source of a suggestion | Suggestions with no reason |

---

## 6. Navigation, routes and shortcuts

**Routes** (hash based; work in web, PWA and Tauri): `#/today`, `#/panels`, `#/library`, `#/calendar`, `#/graph`, `#/reflections`, `#/trash`, `#/settings`. Deep links `hecate://node/<id>` open that node in a panel.

| Shortcut | Action |
| --- | --- |
| `Cmd/Ctrl+K` | Command palette |
| `Alt+T` | Today |
| `G` then `C` / `G` | Calendar / Graph (when not editing) |
| `C` | Focus the capture bar (when not editing) |
| `Cmd/Ctrl+Click` on a bullet or reference | Open beside, in a new panel (up to 3) |
| `Cmd/Ctrl+\` | Toggle the sidebar |
| `Cmd/Ctrl+Shift+\` | Toggle the suggestion queue |
| `Cmd/Ctrl+Z` / `Shift+Z` | Undo / Redo |
| `?` | Shortcut sheet |
| In the queue: `enter` `d` `l` `b` `x` `?` `z`, arrows | Start, done, later, too big, not for me, why, undo, move |

Single-letter shortcuts fire only when no text field has focus.

---

## 7. States catalog

| Situation | Presentation |
| --- | --- |
| Empty day | Title, then one dashed row: "Start writing, or press `C` to capture" |
| Empty tag instances | Centred "No #book yet" with a secondary "Create one" button |
| Search with no results | "Nothing matches 'x'" with "Create note 'x'" |
| Loading | Skeleton rows at 60% opacity |
| Write failure | Status bar turns `--red`, toast with Retry; edits stay in memory |
| On-device model unavailable | The coach keeps working on rules; Settings says the model could not be loaded, with Retry |
| First run | 4-step tour; a removable sample workspace from the graph's Samples menu |

---

## 8. Rules for AI coding agents

1. Read this file before changing anything under `apps/web/src` or `packages/ui/src`.
2. Use the tokens and classes in sections 2 and 4. If something is missing, add a token to `apps/web/src/index.css` for **both** themes and document it here in the same change.
3. After a UI change, run `pnpm -r test` and `pnpm --filter @hecate/web build`, and look at the screen in both themes.
4. When the FRD and this file disagree, the FRD wins for data and behaviour; this file wins for look and interaction.
