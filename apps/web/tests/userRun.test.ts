import { describe, it, expect, beforeEach } from 'vitest';
import { MemoryStorageAdapter, HecateDatabase } from '@hecate/storage';
import { UndoStack } from '@hecate/core';
import { useWorkspaceStore, PanelState } from '../src/store/workspaceStore';

// Bugs found by using the app the way a person would (Dec 20 test run)
describe('Everyday flows: capture, tags, undo, delete', () => {
  let db: HecateDatabase;
  let todayId: string;

  beforeEach(async () => {
    const adapter = new MemoryStorageAdapter();
    await adapter.init();
    db = await HecateDatabase.create(adapter);
    const today = await db.nodes.getOrCreateDayNode('2026-12-20');
    todayId = today.id;
    useWorkspaceStore.setState({
      db,
      version: 0,
      todayNodeId: todayId,
      activePanels: [{ id: 'panel-0', nodeId: todayId, view: 'list', zoomPath: [] } as PanelState],
      activePanelIndex: 0,
      selectedNodeIds: [],
      deleteConfirmInfo: null,
      reflectionEngine: null,
      undoStack: new UndoStack(200),
    } as any);
  });

  const kids = async () => (await db.nodes.getChildren(todayId)).map((n) => n.content);

  it('capture strips the tag without leaving double spaces', async () => {
    await useWorkspaceStore.getState().captureToToday('Call #task the dentist');
    expect(await kids()).toEqual(['Call the dentist']);
  });

  it('capture turns @tomorrow into a date and [[Title]] into a link', async () => {
    const plan = await db.nodes.create({ content: 'Plan the trip' });
    await useWorkspaceStore.getState().captureToToday('Ask Sam about [[Plan the trip]] @tomorrow');
    const [text] = await kids();
    expect(text).toMatch(new RegExp(`^Ask Sam about \\[\\[node:${plan.id}\\]\\] \\[\\[date:\\d{4}-\\d{2}-\\d{2}\\]\\]$`));
    expect((await db.refs.getBacklinks(plan.id)).length).toBe(1);
  });

  it('undo of adding a tag removes it (it used to add it again)', async () => {
    const node = await useWorkspaceStore.getState().createNode({ parent_id: todayId, content: 'Buy milk' });
    const tag = await db.tags.getTagByName('task');
    await useWorkspaceStore.getState().applyTag(node.id, tag!.id);
    expect((await db.tags.getTagsForNode(node.id)).length).toBe(1);
    await useWorkspaceStore.getState().undo();
    expect((await db.tags.getTagsForNode(node.id)).length).toBe(0);
  });

  it('a new note can be undone and redone', async () => {
    const node = await useWorkspaceStore.getState().createNode({ parent_id: todayId, content: 'Read 20 pages' });
    await useWorkspaceStore.getState().undo();
    expect(await kids()).toEqual([]);
    await useWorkspaceStore.getState().redo();
    expect(await kids()).toEqual(['Read 20 pages']);
    expect((await db.nodes.getById(node.id))?.deleted_at).toBeNull();
  });

  it('undo of a delete brings the note and its links back', async () => {
    const target = await useWorkspaceStore.getState().createNode({ parent_id: todayId, content: 'Plan the trip' });
    const linker = await useWorkspaceStore
      .getState()
      .createNode({ parent_id: todayId, content: `Ask Sam about [[node:${target.id}]]` });
    await useWorkspaceStore.getState().deleteNode(target.id);
    expect((await db.nodes.getById(linker.id))?.content).toBe('Ask Sam about Plan the trip');

    await useWorkspaceStore.getState().undo();
    expect((await db.nodes.getById(target.id))?.deleted_at).toBeNull();
    expect((await db.nodes.getById(linker.id))?.content).toBe(`Ask Sam about [[node:${target.id}]]`);
  });
});
