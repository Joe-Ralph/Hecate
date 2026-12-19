# Hecate: notes for Claude Code

## UI work

Every screen, page and component follows **`Hecate Design System — README.md`** (version 2.0: Panels layout and light theme, Console dark theme and suggestion queue). Read it before you touch `apps/web/src` or `packages/ui/src`.

- Colours come only from the CSS variables in `apps/web/src/index.css`. No hex, `rgb()` or Tailwind palette colours in components. A missing colour means a new token, added for both the light and dark theme, and documented in the design system file in the same change.
- Public Sans for words, JetBrains Mono only for numbers, dates, durations, breadcrumbs and keys. Sentence case, no uppercase labels.
- One accent-filled button per view. Shadows only on floating layers.
- New pages render inside the shell's panel card and use the 48 px panel header pattern. Reuse components from `packages/ui` first.
- Check the result in both themes (the sun/moon button beside the command bar).

The taste-skill plugin (`.claude/settings.json`) is enabled for design work. Where its general advice differs from the design system file, the design system file wins: Hecate is an app, not a marketing page.

## Checks

- `pnpm -r test` and `pnpm --filter @hecate/web build` before you push.
- `packages/reflection/tests/tasks.test.ts` and `dislike.test.ts` currently fail late in the day (they depend on the local hour); they fail on main too.
