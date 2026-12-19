/**
 * Hecate Design System Tokens
 * Panels layout, light theme by default, Console colours for the dark theme
 */

export const COLORS = {
  // Console dark theme, the canonical values. Runtime theming uses the CSS
  // variables of the same names in apps/web/src/index.css; the light Panels
  // theme overrides them there.
  bg: '#0b0c0c',
  bgPanel: '#141615',
  bgSide: '#0b0c0c',
  surface: '#1c1e1d',
  surface2: '#181a19',
  hover: '#202321',
  hoverNav: '#202321',
  active: '#262927',
  active2: '#2a2d2b',
  border: '#2a2d2b',
  borderStrong: '#3a3e3b',

  // Text
  text: '#e7e5df',
  text2: '#cfccc5',
  text3: '#b8b5ad',
  muted: '#8c8981',
  faint: '#858279',

  // Accent and semantic
  accent: '#f0a23b',
  accentBg: '#2a2113',
  accentBorder: '#6b4f22',
  accentChip: '#33281a',
  refUnderline: '#a8732c',
  success: '#7fc48a',
  successBg: '#1a2a1e',
  danger: '#e8856a',

  // Supertag palette: theme-aware CSS variables
  supertags: {
    task: { text: 'var(--tag-task-text)', bg: 'var(--tag-task-bg)' },
    book: { text: 'var(--tag-book-text)', bg: 'var(--tag-book-bg)' },
    person: { text: 'var(--tag-person-text)', bg: 'var(--tag-person-bg)' },
  },
} as const;

export const LIGHT_COLORS = {
  bg: '#e9ecee',
  bgPanel: '#ffffff',
  text: '#15191d',
  muted: '#5b6570',
  accent: '#0b5f6b',
  border: '#dde2e6',
} as const;

export const RADII = {
  checkbox: 4,
  chip: 4,
  field: 6,
  nav: 6,
  row: 6,
  button: 6,
  input: 8,
  card: 10,
  featuredCard: 10,
} as const;

export const LAYOUT = {
  sidebarWidth: 232,
  sidebarCollapsedWidth: 56,
  coachRailWidth: 344,
  coachRailCollapsedWidth: 40,
  coachQueueHeight: 76,
  panelGap: 10,
  topBarHeight: 56,
  statusBarHeight: 32,
  mainColumnMaxWidth: 760,
  mainColumnSidePadding: 32,
  commandPaletteWidth: 640,
} as const;

export const TYPOGRAPHY = {
  fonts: {
    ui: "'Public Sans', system-ui, -apple-system, sans-serif",
    mono: "'JetBrains Mono', ui-monospace, monospace",
  },
  weights: {
    regular: 400,
    medium: 500,
    semibold: 600,
  },
} as const;
