import { describe, it, expect } from 'vitest';
import { COLORS, LIGHT_COLORS, RADII, LAYOUT, TYPOGRAPHY } from '../src/tokens';

describe('Hecate UI Design System Invariants (Panels light, Console dark)', () => {
  it('Console dark tokens use graphite surfaces and one amber accent', () => {
    expect(COLORS.bg).toBe('#0b0c0c');
    expect(COLORS.bgPanel).toBe('#141615');
    expect(COLORS.border).toBe('#2a2d2b');
    expect(COLORS.text).toBe('#e7e5df');
    expect(COLORS.muted).toBe('#8c8981');
    expect(COLORS.accent).toBe('#f0a23b');
    expect(COLORS.success).toBe('#7fc48a');
  });

  it('Panels light tokens use a cool grey desk, white panels and a teal accent', () => {
    expect(LIGHT_COLORS.bg).toBe('#e9ecee');
    expect(LIGHT_COLORS.bgPanel).toBe('#ffffff');
    expect(LIGHT_COLORS.accent).toBe('#0b5f6b');
  });

  it('Supertag colours follow the active theme', () => {
    expect(COLORS.supertags.task.text).toBe('var(--tag-task-text)');
    expect(COLORS.supertags.book.bg).toBe('var(--tag-book-bg)');
    expect(COLORS.supertags.person.text).toBe('var(--tag-person-text)');
  });

  it('Radii scale is tight and consistent', () => {
    expect(RADII.checkbox).toBe(4);
    expect(RADII.chip).toBe(4);
    expect(RADII.row).toBe(6);
    expect(RADII.button).toBe(6);
    expect(RADII.card).toBe(10);
  });

  it('Layout constants match Section 2.3 strictly', () => {
    expect(LAYOUT.sidebarWidth).toBe(232);
    expect(LAYOUT.sidebarCollapsedWidth).toBe(56);
    expect(LAYOUT.coachRailWidth).toBe(344);
    expect(LAYOUT.coachRailCollapsedWidth).toBe(40);
    expect(LAYOUT.topBarHeight).toBe(56);
    expect(LAYOUT.statusBarHeight).toBe(32);
    expect(LAYOUT.mainColumnMaxWidth).toBe(760);
    expect(LAYOUT.mainColumnSidePadding).toBe(32);
    expect(LAYOUT.commandPaletteWidth).toBe(640);
  });

  it('Typography hierarchy matches Section 2.2', () => {
    expect(TYPOGRAPHY.weights.regular).toBe(400);
    expect(TYPOGRAPHY.weights.medium).toBe(500);
    expect(TYPOGRAPHY.weights.semibold).toBe(600);
  });
});

import React from 'react';
import { renderToString } from 'react-dom/server';
import { ReferenceChip } from '../src/components/ReferenceChip';
import { ReflectionCard } from '../src/coach/ReflectionCard';
import { Reflection } from '@hecate/reflection';

describe('ReferenceChip and ReflectionCard Source Note UI', () => {
  it('ReferenceChip renders chip variant with proper badge styling and truncate', () => {
    const html = renderToString(
      React.createElement(ReferenceChip, {
        targetId: 'node-1',
        title: 'Review Hecate System Architecture',
        variant: 'chip',
      })
    );

    expect(html).toContain('Review Hecate System Architecture');
    expect(html).toContain('font-mono');
    expect(html).toContain('truncate');
    expect(html).toContain('min-w-0');
  });

  it('ReflectionCard displays single source note with actual title in header', () => {
    const reflection: Reflection = {
      id: 'ref-1',
      kind: 'close_loop',
      status: 'shown',
      slot: 1,
      title: 'Clear 1 overdue item (15 min)',
      rationale: 'You have 1 open loop waiting for a decision.',
      steps: ['Take action'],
      category: 'work',
      durationMin: 15,
      wording: 'template',
      sourceNodeIds: ['node-overdue'],
      score: 0.9,
    };

    const html = renderToString(
      React.createElement(ReflectionCard, {
        reflection,
        sourceNodeTitles: { 'node-overdue': 'Important Architecture RFC' },
        onDone: () => {},
        onSkip: () => {},
        onSnooze: () => {},
        onSaveAsNode: () => {},
      })
    );

    expect(html).toContain('Important Architecture RFC');
    expect(html).not.toContain('Source Note');
    expect(html).not.toContain('General');
  });

  it('ReflectionCard handles multiple source notes cleanly without header clipping', () => {
    const reflection: Reflection = {
      id: 'ref-2',
      kind: 'connect',
      status: 'shown',
      slot: 0,
      title: "Link 'Node A' and 'Node B' (10 min)",
      rationale: 'These two notes appear related but are not yet linked.',
      steps: ['Read both notes', 'Add a reference between them'],
      category: 'learning',
      durationMin: 10,
      wording: 'template',
      sourceNodeIds: ['node-a', 'node-b'],
      score: 0.95,
    };

    const html = renderToString(
      React.createElement(ReflectionCard, {
        reflection,
        isFeatured: true,
        sourceNodeTitles: {
          'node-a': 'Review Hecate System Architecture',
          'node-b': 'Sync Engine Protocol Specification',
        },
        onDone: () => {},
        onSkip: () => {},
        onSnooze: () => {},
        onSaveAsNode: () => {},
      })
    );

    // Header has the clean count badge
    expect(html).toContain('2 sources');
    // Body shows the dedicated Sources section with both real titles
    expect(html).toContain('Sources:');
    expect(html).toContain('Review Hecate System Architecture');
    expect(html).toContain('Sync Engine Protocol Specification');
    // Should NOT contain the buggy cut-off fallback
    expect(html).not.toContain('Source Note');
  });

  it('ReflectionCard displays General for evergreen reflections with no source notes', () => {
    const reflection: Reflection = {
      id: 'ref-3',
      kind: 'evergreen',
      status: 'shown',
      slot: 2,
      title: 'Take a 20-minute walk (20 min)',
      rationale: 'A small action to invest in health.',
      steps: ['Walk'],
      category: 'health',
      durationMin: 20,
      wording: 'template',
      sourceNodeIds: [],
      score: 0.5,
    };

    const html = renderToString(
      React.createElement(ReflectionCard, {
        reflection,
        onDone: () => {},
        onSkip: () => {},
        onSnooze: () => {},
        onSaveAsNode: () => {},
      })
    );

    expect(html).toContain('General');
    expect(html).not.toContain('sources');
    expect(html).not.toContain('Sources:');
  });
});
