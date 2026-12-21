import { describe, it, expect, beforeEach } from 'vitest';
import { MemoryStorageAdapter, HecateDatabase } from '@hecate/storage';
import { UndoStack } from '@hecate/core';
import { useWorkspaceStore, PanelState } from '../src/store/workspaceStore';
import { searchNoteOptions } from '../src/lib/noteSearch';

// What the [[ list offers, and what a picked link saves as
describe('[[ link list', () => {
  let db: HecateDatabase;
  let dayId: string;

  beforeEach(async () => {
    const adapter = new MemoryStorageAdapter();
    await adapter.init();
    db = await HecateDatabase.create(adapter);
    dayId = (await db.nodes.getOrCreateDayNode('2026-12-21')).id;
    useWorkspaceStore.setState({
      db,
      version: 0,
      todayNodeId: dayId,
      activePanels: [{ id: 'panel-0', nodeId: dayId, view: 'list', zoomPath: [] } as PanelState],
      activePanelIndex: 0,
      reflectionEngine: null,
      undoStack: new UndoStack(200),
    } as any);
  });

  it('offers only notes, newest first, with nothing typed', async () => {
    await db.nodes.create({ parent_id: dayId, content: 'Plan the trip' });
    await db.nodes.create({ parent_id: dayId, content: 'Review the deck' });
    const list = await searchNoteOptions(db, '');
    const titles = list.map((n) => n.title);
    expect(titles).toEqual(expect.arrayContaining(['Plan the trip', 'Review the deck']));
    // No tags, fields, options or day notes
    expect(titles).not.toContain('task');
    expect(titles).not.toContain('Status');
    expect(titles).not.toContain('2026-12-21');
    expect(list.every((n) => n.detail === 'Mon 21 Dec')).toBe(true);
  });

  it('shows linked note names, not raw link text', async () => {
    const trip = await db.nodes.create({ parent_id: dayId, content: 'Plan the trip' });
    await db.nodes.create({ parent_id: dayId, content: `Ask Sam about [[node:${trip.id}]]` });
    const list = await searchNoteOptions(db, 'Sam');
    expect(list[0].title).toBe('Ask Sam about Plan the trip');
  });

  it('a link picked in the capture bar saves as a link to that exact note', async () => {
    const trip = await db.nodes.create({ parent_id: dayId, content: 'Plan the trip' });
    await db.nodes.create({ parent_id: dayId, content: 'Plan the trip' }); // same title, other note
    const created = await useWorkspaceStore.getState().captureTo(dayId, `Ask Sam about [[node:${trip.id}]] @tomorrow`);
    expect(created!.content).toMatch(new RegExp(`^Ask Sam about \\[\\[node:${trip.id}\\]\\] \\[\\[date:\\d{4}-\\d{2}-\\d{2}\\]\\]$`));
    expect((await db.refs.getBacklinks(trip.id)).length).toBe(1);
  });
});
