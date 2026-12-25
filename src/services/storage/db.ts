import Dexie, { type Table } from 'dexie';
import type {
  SyncChange,
  SyncConflictRecord,
  SyncMetaRecord,
} from '@/services/sync/syncTypes';
import type { EntityId, ISODateString } from '@/types/common';

export interface FolderRecord {
  readonly id: EntityId;
  readonly name: string;
  readonly parentId: EntityId | null;
  readonly skill_id?: EntityId | null;
  readonly revision?: number;
  readonly createdAt: ISODateString;
  readonly updatedAt: ISODateString;
  readonly deletedAt?: ISODateString;
}

export type NoteType = 'markdown' | 'code' | 'canvas' | 'text';
export type CodeLanguage =
  | 'cpp'
  | 'python'
  | 'c'
  | 'typescript'
  | 'javascript'
  | 'sql';

export interface NoteRecord {
  readonly id: EntityId;
  readonly folderId: EntityId | null;
  readonly title: string;
  readonly content: string;
  readonly type?: NoteType;
  readonly language?: CodeLanguage;
  readonly isFavorite: boolean;
  readonly isDaily: boolean;
  readonly dailyDate?: string;
  readonly revision: number;
  readonly createdAt: ISODateString;
  readonly updatedAt: ISODateString;
  readonly deletedAt?: ISODateString;
}

export interface NoteLinkRecord {
  readonly id: EntityId;
  readonly sourceNoteId: EntityId;
  readonly targetNoteId: EntityId | null;
  readonly targetTitle: string;
  readonly rawText: string;
  readonly createdAt: ISODateString;
}

export interface TagRecord {
  readonly id: EntityId;
  readonly name: string;
  readonly createdAt: ISODateString;
}

export interface NoteTagRecord {
  readonly id: EntityId;
  readonly noteId: EntityId;
  readonly tagId: EntityId;
}

export interface AttachmentRecord {
  readonly id: EntityId;
  readonly noteId: EntityId;
  readonly fileName: string;
  readonly mimeType: string;
  readonly size: number;
  readonly data: Blob;
  readonly createdAt: ISODateString;
  readonly deletedAt?: ISODateString;
}

export type TaskStatus = 'todo' | 'in_progress' | 'done';
export type TaskPriority = 'low' | 'medium' | 'high';

export interface TaskRecord {
  readonly id: EntityId;
  readonly userId: EntityId;
  readonly title: string;
  readonly description?: string;
  readonly status: TaskStatus;
  readonly priority: TaskPriority;
  readonly startDate?: string;
  readonly dueDate?: string;
  readonly dueTime?: string;
  readonly durationMinutes?: number;
  readonly tags: readonly string[];
  readonly category?: string;
  readonly group?: string;
  readonly isBacklog?: boolean;
  readonly isStarred?: boolean;
  readonly linkedNoteIds: readonly EntityId[];
  readonly skill_id?: EntityId | null;
  readonly topic_id?: EntityId | null;
  readonly createdAt: ISODateString;
  readonly updatedAt: ISODateString;
  readonly completedAt?: ISODateString;
  readonly deletedAt?: ISODateString;
  readonly revision: number;
  readonly lastSyncedRevision?: number;
  readonly lastSyncedUpdatedAt?: ISODateString;
}

export type EventCategory =
  | 'study'
  | 'work'
  | 'personal'
  | 'meeting'
  | 'other';

export type EventColor =
  | 'blue'
  | 'sage'
  | 'amber'
  | 'rose'
  | 'violet'
  | 'slate'
  | 'terracotta';

export interface CalendarEventRecord {
  readonly id: EntityId;
  readonly userId: EntityId;
  readonly title: string;
  readonly description?: string;
  readonly location?: string;
  readonly startAt: ISODateString;
  readonly endAt: ISODateString;
  readonly allDay: boolean;
  readonly timezone?: string;
  readonly category: EventCategory;
  readonly color?: EventColor | string;
  readonly linkedNoteIds: readonly EntityId[];
  readonly linkedTaskIds: readonly EntityId[];
  readonly rrule?: string;
  readonly exdates?: readonly string[];
  readonly googleEventId?: string;
  readonly googleCalendarId?: string;
  readonly googleEtag?: string;
  readonly googleUpdatedAt?: ISODateString;
  readonly googleSyncedRevision?: number;
  readonly createdAt: ISODateString;
  readonly updatedAt: ISODateString;
  readonly deletedAt?: ISODateString;
  readonly revision: number;
  readonly lastSyncedRevision?: number;
  readonly lastSyncedUpdatedAt?: ISODateString;
}

export interface NoteRevisionRecord {
  readonly id: EntityId;
  readonly noteId: EntityId;
  readonly title: string;
  readonly content: string;
  readonly revision: number;
  readonly createdAt: ISODateString;
}

export interface DriveNoteMappingRecord {
  readonly id: EntityId;
  readonly userId: EntityId;
  readonly localNoteId: EntityId;
  readonly driveFileId: string;
  readonly driveFolderId: string;
  readonly driveFileName?: string;
  readonly lastKnownModifiedTime?: ISODateString;
  readonly lastKnownChecksum?: string;
  readonly createdAt: ISODateString;
  readonly updatedAt: ISODateString;
}

export type HabitCategory = string;
export const DEFAULT_HABIT_CATEGORIES = [
  'Study',
  'Health',
  'Focus',
  'Personal',
] as const;
export type HabitFrequency = 'daily' | 'weekdays' | 'custom_days';
export type HabitAccentColor =
  | 'sage'
  | 'amber'
  | 'blue'
  | 'terracotta'
  | 'violet';

export interface HabitRecord {
  readonly id: EntityId;
  readonly userId: EntityId;
  readonly title: string;
  readonly description?: string;
  readonly category: HabitCategory;
  readonly frequency: HabitFrequency;
  readonly targetDays: readonly number[];
  readonly accentColor: HabitAccentColor;
  readonly sortOrder: number;
  readonly isArchived: boolean;
  readonly createdAt: ISODateString;
  readonly updatedAt: ISODateString;
}

export interface HabitLogRecord {
  readonly id: EntityId;
  readonly habitId: EntityId;
  readonly userId: EntityId;
  readonly completedDate: string; // YYYY-MM-DD local date
  readonly createdAt: ISODateString;
}

export interface FocusSessionRecord {
  readonly id: EntityId;
  readonly userId: EntityId;
  readonly taskId: EntityId | null;
  readonly taskTitle: string | null;
  readonly durationMinutes: number;
  readonly completedAt: ISODateString;
}

export type ActiveFocusSessionMode = 'focus' | 'break' | 'stopwatch';
export type ActiveFocusSessionStatus =
  | 'running'
  | 'paused'
  | 'completed'
  | 'cancelled';
export type FocusSourceDevice = 'desktop' | 'mobile' | 'web';

export interface ActiveFocusSessionRecord {
  readonly id: EntityId;
  readonly userId: EntityId;
  readonly taskId: EntityId | null;
  readonly taskTitle: string | null;
  readonly mode: ActiveFocusSessionMode;
  readonly status: ActiveFocusSessionStatus;
  readonly durationSeconds: number;
  readonly startedAt: ISODateString;
  readonly endAt: ISODateString | null;
  readonly pausedRemainingSeconds: number | null;
  readonly strictLockIn: boolean;
  readonly sourceDevice: FocusSourceDevice;
  readonly updatedAt: ISODateString;
  readonly pendingSync?: boolean;
}

export type FocusBlocklistItemKind = 'app' | 'website' | 'category';

export interface FocusBlocklistItemRecord {
  readonly id: EntityId;
  readonly userId: EntityId;
  readonly label: string;
  readonly kind: FocusBlocklistItemKind;
  readonly enabled: boolean;
  readonly createdAt: ISODateString;
  readonly updatedAt: ISODateString;
  readonly deletedAt?: ISODateString;
}

export interface SkillRecord {
  readonly id: EntityId;
  readonly name: string;
  readonly description?: string;
  readonly icon: string;
  readonly color: string;
  readonly target_hours?: number;
  readonly mindmap_data?: Record<string, unknown> | null;
  readonly order_index: number;
  readonly created_at: ISODateString;
  readonly updated_at: ISODateString;
  readonly deleted_at?: ISODateString | null;
}

export interface SkillTopicRecord {
  readonly id: EntityId;
  readonly skill_id: EntityId;
  readonly section_name: string;
  readonly title: string;
  readonly progress_note?: string | null;
  readonly is_completed: boolean;
  readonly completed_at?: ISODateString | null;
  readonly order_index: number;
  readonly created_at: ISODateString;
  readonly updated_at: ISODateString;
  readonly deleted_at?: ISODateString | null;
}

/**
 * Single local-first IndexedDB database for Nexus powered by Dexie.js.
 * Schema upgrades must increment version numbers rather than recreating stores
 * so existing local data is preserved.
 */
export class NexusDatabase extends Dexie {
  folders!: Table<FolderRecord, EntityId>;
  notes!: Table<NoteRecord, EntityId>;
  note_links!: Table<NoteLinkRecord, EntityId>;
  tags!: Table<TagRecord, EntityId>;
  note_tags!: Table<NoteTagRecord, EntityId>;
  attachments!: Table<AttachmentRecord, EntityId>;
  note_revisions!: Table<NoteRevisionRecord, EntityId>;
  drive_note_mappings!: Table<DriveNoteMappingRecord, EntityId>;
  sync_changes!: Table<SyncChange, EntityId>;
  sync_conflicts!: Table<SyncConflictRecord, EntityId>;
  sync_meta!: Table<SyncMetaRecord, string>;
  tasks!: Table<TaskRecord, EntityId>;
  calendar_events!: Table<CalendarEventRecord, EntityId>;
  habits!: Table<HabitRecord, EntityId>;
  habit_logs!: Table<HabitLogRecord, EntityId>;
  focus_sessions!: Table<FocusSessionRecord, EntityId>;
  focus_blocklist!: Table<FocusBlocklistItemRecord, EntityId>;
  active_focus_sessions!: Table<ActiveFocusSessionRecord, EntityId>;
  skills!: Table<SkillRecord, EntityId>;
  skill_topics!: Table<SkillTopicRecord, EntityId>;

  constructor() {
    super('nexus_db');

    this.version(1).stores({
      folders: 'id, parentId, name, updatedAt, deletedAt',
      notes: 'id, folderId, title, isFavorite, isDaily, dailyDate, updatedAt, deletedAt',
      note_links: 'id, sourceNoteId, targetNoteId, targetTitle, [sourceNoteId+targetNoteId]',
      tags: 'id, &name',
      note_tags: 'id, noteId, tagId, [noteId+tagId]',
      attachments: 'id, noteId, fileName, mimeType, createdAt',
      note_revisions: 'id, noteId, revision, createdAt',
      offline_operations: 'id, entityType, entityId, queuedAt',
    });

    this.version(2).stores({
      folders: 'id, parentId, name, updatedAt, deletedAt',
      notes: 'id, folderId, title, isFavorite, isDaily, dailyDate, updatedAt, deletedAt',
      note_links: 'id, sourceNoteId, targetNoteId, targetTitle, [sourceNoteId+targetNoteId]',
      tags: 'id, &name',
      note_tags: 'id, noteId, tagId, [noteId+tagId]',
      attachments: 'id, noteId, fileName, mimeType, createdAt',
      note_revisions: 'id, noteId, revision, createdAt',
      offline_operations: 'id, entityType, entityId, queuedAt',
      drive_note_mappings: 'id, &localNoteId, driveFileId, userId, updatedAt',
    });

    this.version(3).stores({
      folders: 'id, parentId, name, updatedAt, deletedAt',
      notes: 'id, folderId, title, isFavorite, isDaily, dailyDate, updatedAt, deletedAt',
      note_links: 'id, sourceNoteId, targetNoteId, targetTitle, [sourceNoteId+targetNoteId]',
      tags: 'id, &name',
      note_tags: 'id, noteId, tagId, [noteId+tagId]',
      attachments: 'id, noteId, fileName, mimeType, createdAt, deletedAt',
      note_revisions: 'id, noteId, revision, createdAt',
      offline_operations: 'id, entityType, entityId, queuedAt',
      drive_note_mappings: 'id, &localNoteId, driveFileId, userId, updatedAt',
      sync_changes: 'id, entityType, entityId, status, createdAt, [entityType+entityId]',
      sync_conflicts: 'id, entityType, entityId, createdAt',
      sync_meta: 'key',
    });

    this.version(4).stores({
      folders: 'id, parentId, name, updatedAt, deletedAt',
      notes: 'id, folderId, title, isFavorite, isDaily, dailyDate, updatedAt, deletedAt',
      note_links: 'id, sourceNoteId, targetNoteId, targetTitle, [sourceNoteId+targetNoteId]',
      tags: 'id, &name',
      note_tags: 'id, noteId, tagId, [noteId+tagId]',
      attachments: 'id, noteId, fileName, mimeType, createdAt, deletedAt',
      note_revisions: 'id, noteId, revision, createdAt',
      offline_operations: 'id, entityType, entityId, queuedAt',
      drive_note_mappings: 'id, &localNoteId, driveFileId, userId, updatedAt',
      sync_changes: 'id, entityType, entityId, status, createdAt, [entityType+entityId]',
      sync_conflicts: 'id, entityType, entityId, createdAt',
      sync_meta: 'key',
      tasks: 'id, userId, status, priority, dueDate, startDate, category, updatedAt, deletedAt',
    });

    this.version(5).stores({
      folders: 'id, parentId, name, updatedAt, deletedAt',
      notes: 'id, folderId, title, isFavorite, isDaily, dailyDate, updatedAt, deletedAt',
      note_links: 'id, sourceNoteId, targetNoteId, targetTitle, [sourceNoteId+targetNoteId]',
      tags: 'id, &name',
      note_tags: 'id, noteId, tagId, [noteId+tagId]',
      attachments: 'id, noteId, fileName, mimeType, createdAt, deletedAt',
      note_revisions: 'id, noteId, revision, createdAt',
      offline_operations: 'id, entityType, entityId, queuedAt',
      drive_note_mappings: 'id, &localNoteId, driveFileId, userId, updatedAt',
      sync_changes: 'id, entityType, entityId, status, createdAt, [entityType+entityId]',
      sync_conflicts: 'id, entityType, entityId, createdAt',
      sync_meta: 'key',
      tasks: 'id, userId, status, priority, dueDate, startDate, category, updatedAt, deletedAt',
      calendar_events: 'id, userId, startAt, endAt, allDay, category, updatedAt, deletedAt',
    });

    this.version(6).stores({
      folders: 'id, parentId, name, updatedAt, deletedAt',
      notes: 'id, folderId, title, isFavorite, isDaily, dailyDate, updatedAt, deletedAt',
      note_links: 'id, sourceNoteId, targetNoteId, targetTitle, [sourceNoteId+targetNoteId]',
      tags: 'id, &name',
      note_tags: 'id, noteId, tagId, [noteId+tagId]',
      attachments: 'id, noteId, fileName, mimeType, createdAt, deletedAt',
      note_revisions: 'id, noteId, revision, createdAt',
      offline_operations: 'id, entityType, entityId, queuedAt',
      drive_note_mappings: 'id, &localNoteId, driveFileId, userId, updatedAt',
      sync_changes: 'id, entityType, entityId, status, createdAt, [entityType+entityId]',
      sync_conflicts: 'id, entityType, entityId, createdAt',
      sync_meta: 'key',
      tasks: 'id, userId, status, priority, dueDate, startDate, category, updatedAt, deletedAt',
      calendar_events: 'id, userId, startAt, endAt, allDay, category, googleEventId, updatedAt, deletedAt',
    });

    this.version(7).stores({
      folders: 'id, parentId, name, updatedAt, deletedAt',
      notes: 'id, folderId, title, isFavorite, isDaily, dailyDate, updatedAt, deletedAt',
      note_links: 'id, sourceNoteId, targetNoteId, targetTitle, [sourceNoteId+targetNoteId]',
      tags: 'id, &name',
      note_tags: 'id, noteId, tagId, [noteId+tagId]',
      attachments: 'id, noteId, fileName, mimeType, createdAt, deletedAt',
      note_revisions: 'id, noteId, revision, createdAt',
      offline_operations: 'id, entityType, entityId, queuedAt',
      drive_note_mappings: 'id, &localNoteId, driveFileId, userId, updatedAt',
      sync_changes: 'id, entityType, entityId, status, createdAt, [entityType+entityId]',
      sync_conflicts: 'id, entityType, entityId, createdAt',
      sync_meta: 'key',
      tasks: 'id, userId, status, priority, dueDate, startDate, category, updatedAt, deletedAt',
      calendar_events: 'id, userId, startAt, endAt, allDay, category, googleEventId, updatedAt, deletedAt',
      habits: 'id, userId, isArchived, sortOrder, createdAt',
      habit_logs: 'id, habitId, userId, completedDate, [habitId+completedDate]',
    });

    this.version(8).stores({
      folders: 'id, parentId, name, updatedAt, deletedAt',
      notes: 'id, folderId, title, isFavorite, isDaily, dailyDate, updatedAt, deletedAt',
      note_links: 'id, sourceNoteId, targetNoteId, targetTitle, [sourceNoteId+targetNoteId]',
      tags: 'id, &name',
      note_tags: 'id, noteId, tagId, [noteId+tagId]',
      attachments: 'id, noteId, fileName, mimeType, createdAt, deletedAt',
      note_revisions: 'id, noteId, revision, createdAt',
      offline_operations: 'id, entityType, entityId, queuedAt',
      drive_note_mappings: 'id, &localNoteId, driveFileId, userId, updatedAt',
      sync_changes: 'id, entityType, entityId, status, createdAt, [entityType+entityId]',
      sync_conflicts: 'id, entityType, entityId, createdAt',
      sync_meta: 'key',
      tasks: 'id, userId, status, priority, dueDate, startDate, category, updatedAt, deletedAt',
      calendar_events: 'id, userId, startAt, endAt, allDay, category, googleEventId, updatedAt, deletedAt',
      habits: 'id, userId, isArchived, sortOrder, createdAt',
      habit_logs: 'id, habitId, userId, completedDate, [habitId+completedDate]',
      focus_sessions: 'id, userId, taskId, completedAt',
    });

    this.version(9).stores({
      folders: 'id, parentId, name, skill_id, updatedAt, deletedAt',
      notes: 'id, folderId, title, isFavorite, isDaily, dailyDate, updatedAt, deletedAt',
      note_links: 'id, sourceNoteId, targetNoteId, targetTitle, [sourceNoteId+targetNoteId]',
      tags: 'id, &name',
      note_tags: 'id, noteId, tagId, [noteId+tagId]',
      attachments: 'id, noteId, fileName, mimeType, createdAt, deletedAt',
      note_revisions: 'id, noteId, revision, createdAt',
      offline_operations: 'id, entityType, entityId, queuedAt',
      drive_note_mappings: 'id, &localNoteId, driveFileId, userId, updatedAt',
      sync_changes: 'id, entityType, entityId, status, createdAt, [entityType+entityId]',
      sync_conflicts: 'id, entityType, entityId, createdAt',
      sync_meta: 'key',
      tasks: 'id, userId, status, priority, dueDate, startDate, category, skill_id, topic_id, updatedAt, deletedAt',
      calendar_events: 'id, userId, startAt, endAt, allDay, category, googleEventId, updatedAt, deletedAt',
      habits: 'id, userId, isArchived, sortOrder, createdAt',
      habit_logs: 'id, habitId, userId, completedDate, [habitId+completedDate]',
      focus_sessions: 'id, userId, taskId, completedAt',
      skills: 'id, name, order_index, updated_at, deleted_at',
      skill_topics: 'id, skill_id, section_name, is_completed, order_index, updated_at, deleted_at',
    });

    // v10: Drop unused legacy offline_operations table (0 reads/writes; superseded by sync_changes).
    this.version(10).stores({
      folders: 'id, parentId, name, skill_id, updatedAt, deletedAt',
      notes: 'id, folderId, title, isFavorite, isDaily, dailyDate, updatedAt, deletedAt',
      note_links: 'id, sourceNoteId, targetNoteId, targetTitle, [sourceNoteId+targetNoteId]',
      tags: 'id, &name',
      note_tags: 'id, noteId, tagId, [noteId+tagId]',
      attachments: 'id, noteId, fileName, mimeType, createdAt, deletedAt',
      note_revisions: 'id, noteId, revision, createdAt',
      offline_operations: null,
      drive_note_mappings: 'id, &localNoteId, driveFileId, userId, updatedAt',
      sync_changes: 'id, entityType, entityId, status, createdAt, [entityType+entityId]',
      sync_conflicts: 'id, entityType, entityId, createdAt',
      sync_meta: 'key',
      tasks: 'id, userId, status, priority, dueDate, startDate, category, skill_id, topic_id, updatedAt, deletedAt',
      calendar_events: 'id, userId, startAt, endAt, allDay, category, googleEventId, updatedAt, deletedAt',
      habits: 'id, userId, isArchived, sortOrder, createdAt',
      habit_logs: 'id, habitId, userId, completedDate, [habitId+completedDate]',
      focus_sessions: 'id, userId, taskId, completedAt',
      skills: 'id, name, order_index, updated_at, deleted_at',
      skill_topics: 'id, skill_id, section_name, is_completed, order_index, updated_at, deleted_at',
    });

    // v11: Add synced Focus Shield blocklist table (`focus_blocklist`).
    this.version(11).stores({
      folders: 'id, parentId, name, skill_id, updatedAt, deletedAt',
      notes: 'id, folderId, title, isFavorite, isDaily, dailyDate, updatedAt, deletedAt',
      note_links: 'id, sourceNoteId, targetNoteId, targetTitle, [sourceNoteId+targetNoteId]',
      tags: 'id, &name',
      note_tags: 'id, noteId, tagId, [noteId+tagId]',
      attachments: 'id, noteId, fileName, mimeType, createdAt, deletedAt',
      note_revisions: 'id, noteId, revision, createdAt',
      offline_operations: null,
      drive_note_mappings: 'id, &localNoteId, driveFileId, userId, updatedAt',
      sync_changes: 'id, entityType, entityId, status, createdAt, [entityType+entityId]',
      sync_conflicts: 'id, entityType, entityId, createdAt',
      sync_meta: 'key',
      tasks: 'id, userId, status, priority, dueDate, startDate, category, skill_id, topic_id, updatedAt, deletedAt',
      calendar_events: 'id, userId, startAt, endAt, allDay, category, googleEventId, updatedAt, deletedAt',
      habits: 'id, userId, isArchived, sortOrder, createdAt',
      habit_logs: 'id, habitId, userId, completedDate, [habitId+completedDate]',
      focus_sessions: 'id, userId, taskId, completedAt',
      focus_blocklist: 'id, userId, label, enabled, updatedAt, deletedAt',
      skills: 'id, name, order_index, updated_at, deleted_at',
      skill_topics: 'id, skill_id, section_name, is_completed, order_index, updated_at, deleted_at',
    });

    // v12: Add offline-first cache for cross-device synced active focus sessions.
    this.version(12).stores({
      folders: 'id, parentId, name, skill_id, updatedAt, deletedAt',
      notes: 'id, folderId, title, isFavorite, isDaily, dailyDate, updatedAt, deletedAt',
      note_links: 'id, sourceNoteId, targetNoteId, targetTitle, [sourceNoteId+targetNoteId]',
      tags: 'id, &name',
      note_tags: 'id, noteId, tagId, [noteId+tagId]',
      attachments: 'id, noteId, fileName, mimeType, createdAt, deletedAt',
      note_revisions: 'id, noteId, revision, createdAt',
      offline_operations: null,
      drive_note_mappings: 'id, &localNoteId, driveFileId, userId, updatedAt',
      sync_changes: 'id, entityType, entityId, status, createdAt, [entityType+entityId]',
      sync_conflicts: 'id, entityType, entityId, createdAt',
      sync_meta: 'key',
      tasks: 'id, userId, status, priority, dueDate, startDate, category, skill_id, topic_id, updatedAt, deletedAt',
      calendar_events: 'id, userId, startAt, endAt, allDay, category, googleEventId, updatedAt, deletedAt',
      habits: 'id, userId, isArchived, sortOrder, createdAt',
      habit_logs: 'id, habitId, userId, completedDate, [habitId+completedDate]',
      focus_sessions: 'id, userId, taskId, completedAt',
      focus_blocklist: 'id, userId, label, enabled, updatedAt, deletedAt',
      active_focus_sessions: 'userId, id, status, updatedAt',
      skills: 'id, name, order_index, updated_at, deleted_at',
      skill_topics: 'id, skill_id, section_name, is_completed, order_index, updated_at, deleted_at',
    });
  }
}

export const db = new NexusDatabase();

export function createUuid(): EntityId {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // Fallback RFC4122-v4 generator for restricted contexts
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const rand = (Math.random() * 16) | 0;
    const value = char === 'x' ? rand : (rand & 0x3) | 0x8;
    return value.toString(16);
  });
}
