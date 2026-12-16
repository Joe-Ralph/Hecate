/**
 * Hecate Core Data Types
 * Strict domain representations with zero DOM or platform imports.
 */

export type NodeKind =
  | 'content'
  | 'field'
  | 'fieldValue'
  | 'tagDef'
  | 'fieldDef'
  | 'search'
  | 'day'
  | 'workspace';

export interface NodeRecord {
  id: string;
  parent_id: string | null;
  position: string;
  kind: NodeKind;
  content: string;
  collapsed: number; // 0 or 1
  done_at: number | null;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
  meta: Record<string, any> | null;
}

export interface NodeTagRecord {
  node_id: string;
  tag_def_id: string;
}

export type RefKind = 'inline' | 'field';

export interface RefRecord {
  source_node_id: string;
  target_node_id: string;
  kind: RefKind;
}

export interface TagFieldDefConfig {
  fieldDefId: string;
  pinned?: boolean;
  default?: any;
  required?: boolean;
}

export interface DefaultContentItem {
  content: string;
  kind?: NodeKind;
  children?: DefaultContentItem[];
}

export interface TagDefMeta {
  color: string;
  extends: string[];
  icon?: string;
  fieldDefs: TagFieldDefConfig[];
  defaultContent?: DefaultContentItem[];
  showCheckbox: boolean;
  buildTitle?: string;
  aiExclude?: boolean;
}

export type FieldType =
  | 'text'
  | 'options'
  | 'date'
  | 'nodeRef'
  | 'boolean'
  | 'url'
  | 'file'
  | 'number';

export interface FieldOption {
  id: string;
  label: string;
  color?: string;
}

export interface FieldDefMeta {
  type: FieldType;
  options?: FieldOption[];
  targetTag?: string;
  min?: number;
  max?: number;
  multi?: boolean;
  autoInit?: 'none' | 'today' | 'currentUser' | 'default';
  defaultValue?: any;
}

export type CommandStep =
  | { type: 'setField'; fieldDefId: string; value: any }
  | { type: 'addTag'; tagId: string }
  | { type: 'removeTag'; tagId: string }
  | { type: 'setDone'; done: boolean }
  | { type: 'shiftDate'; fieldDefId: string; days: number }
  | { type: 'moveTo'; targetParentId: string };

export interface CommandRecord {
  id: string;
  name: string;
  description: string | null;
  steps: CommandStep[];
  scope: string | null; // tagDefId or null
}

export interface SettingsMap {
  theme?: 'dark' | 'light' | 'system';
  fontSize?: number;
  accentColor?: string;
  /** Local time ("HH:MM") for the daily coach notification; empty or null = off. */
  coachNotificationTime?: string | null;
  /** Turn to-dos the coach finds in notes into task nodes automatically (default on). */
  coachAutoCreateTasks?: boolean;
  /** Run a small language-understanding model on this device for the coach. Off by default. */
  coachLocalModel?: boolean;
  /** Folder or URL holding the model files (`<url>/Xenova/all-MiniLM-L6-v2/...`). Empty = default source. */
  coachLocalModelUrl?: string;
  [key: string]: any;
}
