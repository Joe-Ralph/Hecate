import { StorageAdapter, NodeRepository, TagRepository } from '@hecate/storage';
import { formatDate, generateKeyBetween } from '@hecate/core';

/**
 * Writes the real nodes the engine creates in the user's outline: tasks
 * under today's day node and notes under a source node. Everything goes
 * through the repositories so references, tags and ordering stay valid.
 */
export class TaskWriter {
  private nodes: NodeRepository;
  private tags: TagRepository;

  constructor(private adapter: StorageAdapter) {
    this.nodes = new NodeRepository(adapter);
    this.tags = new TagRepository(adapter, this.nodes);
  }

  private async positionAfterLastChild(parentId: string): Promise<string> {
    const children = await this.nodes.getChildren(parentId);
    const last = children.length > 0 ? children[children.length - 1].position : null;
    return generateKeyBetween(last, null);
  }

  /**
   * Creates a task under today's day node: `<title> [[node:<source>]]`,
   * tagged `task` (the tag is created with a checkbox when missing).
   */
  async createTask(title: string, sourceNodeId: string | undefined, now: number = Date.now()): Promise<string> {
    const day = await this.nodes.getOrCreateDayNode(formatDate(new Date(now)));
    const clean = title.replace(/\s*\(\d+\s*min\)\s*$/i, '').trim() || 'Task';
    const sourceAlive = sourceNodeId ? await this.nodes.getById(sourceNodeId) : null;
    const node = await this.nodes.create({
      parent_id: day.id,
      position: await this.positionAfterLastChild(day.id),
      kind: 'content',
      content: sourceAlive ? `${clean} [[node:${sourceNodeId}]]` : clean,
    });
    const tag =
      (await this.tags.getTagByName('task')) || (await this.tags.createTag('task', { showCheckbox: true, color: '#f28b82' }));
    await this.tags.applyTag(node.id, tag.id);
    return node.id;
  }

  /** Adds a plain note as the last child of `parentId`. Returns null when the parent is gone. */
  async addChildNote(parentId: string, content: string): Promise<string | null> {
    if (!(await this.nodes.getById(parentId))) return null;
    const node = await this.nodes.create({
      parent_id: parentId,
      position: await this.positionAfterLastChild(parentId),
      kind: 'content',
      content,
    });
    return node.id;
  }

  async setDone(nodeId: string, done: boolean): Promise<void> {
    await this.nodes.updateDone(nodeId, done);
  }

  /** Moves the node to Trash (soft delete). */
  async trash(nodeId: string): Promise<void> {
    await this.nodes.deleteNode(nodeId);
  }

  /** Brings a trashed node back, including the references in its text. */
  async restore(nodeId: string): Promise<void> {
    await this.nodes.restoreNode(nodeId);
    const node = await this.nodes.getById(nodeId);
    if (node) await this.nodes.updateContent(nodeId, node.content);
  }

  /** Task nodes created today (local time) from action-item reflections. */
  async countCreatedToday(now: number = Date.now()): Promise<number> {
    const d = new Date(now);
    const startOfDay = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const rows = await this.adapter.query<{ count: number }>(
      `SELECT count(*) as count FROM reflection r
       JOIN node n ON n.id = r.saved_node_id
       WHERE r.kind = 'action_item' AND n.created_at >= ?`,
      [startOfDay]
    );
    return Number(rows[0]?.count || 0);
  }

  /** Content of a live (not deleted, not done) node, or null. */
  async liveContent(nodeId: string): Promise<string | null> {
    const node = await this.nodes.getById(nodeId);
    return node && !node.done_at ? node.content : null;
  }
}
