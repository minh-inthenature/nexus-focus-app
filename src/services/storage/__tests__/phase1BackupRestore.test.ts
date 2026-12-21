import JSZip from 'jszip';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AttachmentRecord,
  CalendarEventRecord,
  FocusSessionRecord,
  FolderRecord,
  HabitLogRecord,
  HabitRecord,
  NoteRecord,
  SkillRecord,
  SkillTopicRecord,
  TaskRecord,
} from '../db';
import type { SyncChange } from '@/services/sync/syncTypes';

function makeMapTable<T extends { id: string }>(store: Map<string, T>) {
  return {
    get: async (id: string) => store.get(id),
    put: async (row: T) => {
      store.set(row.id, row);
    },
    add: async (row: T) => {
      store.set(row.id, row);
    },
    update: async (id: string, patch: Partial<T>) => {
      const existing = store.get(id);
      if (!existing) return 0;
      store.set(id, { ...existing, ...patch });
      return 1;
    },
    delete: async (id: string) => {
      store.delete(id);
    },
    clear: async () => {
      store.clear();
    },
    bulkAdd: async (rows: T[]) => {
      for (const r of rows) store.set(r.id, r);
    },
    bulkPut: async (rows: T[]) => {
      for (const r of rows) store.set(r.id, r);
    },
    toArray: async () => Array.from(store.values()),
    filter: (fn: (row: T) => boolean) => ({
      toArray: async () => Array.from(store.values()).filter(fn),
    }),
    where: (field: string) => ({
      equals: (val: unknown) => {
        const match = (r: T) => {
          if (field === '[entityType+entityId]' && Array.isArray(val)) {
            const rec = r as unknown as { entityType?: unknown; entityId?: unknown };
            return rec.entityType === val[0] && rec.entityId === val[1];
          }
          return (r as unknown as Record<string, unknown>)[field] === val;
        };
        return {
          toArray: async () => Array.from(store.values()).filter(match),
          first: async () => Array.from(store.values()).find(match),
          filter: (fn: (r: T) => boolean) => ({
            first: async () => Array.from(store.values()).find((r) => match(r) && fn(r)),
            toArray: async () => Array.from(store.values()).filter((r) => match(r) && fn(r)),
          }),
        };
      },
    }),
  };
}

const state = vi.hoisted(() => {
  const stores = {
    folders: new Map<string, FolderRecord>(),
    notes: new Map<string, NoteRecord>(),
    note_links: new Map<string, { id: string }>(),
    tags: new Map<string, { id: string; name: string; createdAt: string }>(),
    note_tags: new Map<string, { id: string }>(),
    attachments: new Map<string, AttachmentRecord>(),
    tasks: new Map<string, TaskRecord>(),
    calendar_events: new Map<string, CalendarEventRecord>(),
    habits: new Map<string, HabitRecord>(),
    habit_logs: new Map<string, HabitLogRecord>(),
    focus_sessions: new Map<string, FocusSessionRecord>(),
    skills: new Map<string, SkillRecord>(),
    skill_topics: new Map<string, SkillTopicRecord>(),
    note_revisions: new Map<string, { id: string }>(),
    drive_note_mappings: new Map<string, { id: string }>(),
    sync_conflicts: new Map<string, { id: string }>(),
    sync_changes: new Map<string, SyncChange>(),
  };
  let localWorkspaceActive = false;
  let uuidCounter = 0;
  const localAttachments: AttachmentRecord[] = [];
  return {
    stores,
    localAttachments,
    isLocal: () => localWorkspaceActive,
    setLocal: (v: boolean) => {
      localWorkspaceActive = v;
    },
    nextId: () => {
      uuidCounter += 1;
      return `bkp-id-${uuidCounter}`;
    },
    reset: () => {
      for (const s of Object.values(stores)) s.clear();
      localAttachments.length = 0;
      localWorkspaceActive = false;
      uuidCounter = 0;
    },
  };
});

vi.mock('@/stores/useWorkspaceStore', () => ({
  isLocalWorkspaceActive: () => state.isLocal(),
}));

vi.mock('../db', () => ({
  createUuid: () => state.nextId(),
  db: {
    folders: makeMapTable(state.stores.folders),
    notes: makeMapTable(state.stores.notes),
    note_links: makeMapTable(state.stores.note_links),
    tags: makeMapTable(state.stores.tags),
    note_tags: makeMapTable(state.stores.note_tags),
    attachments: makeMapTable(state.stores.attachments),
    tasks: makeMapTable(state.stores.tasks),
    calendar_events: makeMapTable(state.stores.calendar_events),
    habits: makeMapTable(state.stores.habits),
    habit_logs: makeMapTable(state.stores.habit_logs),
    focus_sessions: makeMapTable(state.stores.focus_sessions),
    skills: makeMapTable(state.stores.skills),
    skill_topics: makeMapTable(state.stores.skill_topics),
    note_revisions: makeMapTable(state.stores.note_revisions),
    drive_note_mappings: makeMapTable(state.stores.drive_note_mappings),
    sync_conflicts: makeMapTable(state.stores.sync_conflicts),
    sync_changes: makeMapTable(state.stores.sync_changes),
    transaction: async (
      _mode: string,
      _tables: unknown,
      fn: () => Promise<unknown>,
    ) => fn(),
  },
}));

vi.mock('../localWorkspace.repository', () => ({
  localListAttachmentsForNote: async (noteId: string) =>
    state.localAttachments.filter((a) => a.noteId === noteId),
  localGetAttachment: async () => null,
  localSaveAttachment: async () => {
    throw new Error('unused');
  },
  localDeleteAttachment: async () => undefined,
  localDeleteUnusedAttachmentsForNote: async () => 0,
  localListFolders: async () => Array.from(state.stores.folders.values()),
  localListNotes: async () => Array.from(state.stores.notes.values()),
  localListTasks: async () => Array.from(state.stores.tasks.values()),
  localListCalendarEvents: async () =>
    Array.from(state.stores.calendar_events.values()),
  localListHabits: async () => Array.from(state.stores.habits.values()),
  localListHabitLogs: async () => Array.from(state.stores.habit_logs.values()),
  localListFocusSessions: async () =>
    Array.from(state.stores.focus_sessions.values()),
  localListSkills: async () => Array.from(state.stores.skills.values()),
  localListSkillTopics: async () =>
    Array.from(state.stores.skill_topics.values()),
}));

import {
  buildFullBackupZipBlob,
  inspectBackupArchive,
  NEXUS_BACKUP_FORMAT,
  NEXUS_BACKUP_SCHEMA_VERSION,
  restoreBackupArchive,
} from '../backup.service';

const NOW = '2026-12-20T09:00:00.000Z';

describe('AUD-005 — Full backup v2, workspace isolation, and safe replace restore', () => {
  beforeEach(() => {
    state.reset();
  });

  it('exports and restores all 10 domain tables in schema v2', async () => {
    state.stores.folders.set('f-1', {
      id: 'f-1',
      name: 'Study',
      parentId: null,
      revision: 1,
      createdAt: NOW,
      updatedAt: NOW,
    });
    state.stores.notes.set('n-1', {
      id: 'n-1',
      folderId: 'f-1',
      title: 'Notes 1',
      content: 'Body',
      isFavorite: false,
      isDaily: false,
      revision: 1,
      createdAt: NOW,
      updatedAt: NOW,
    });
    state.stores.attachments.set('a-1', {
      id: 'a-1',
      noteId: 'n-1',
      fileName: 'pic.png',
      mimeType: 'image/png',
      size: 4,
      data: new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }),
      createdAt: NOW,
    });
    state.stores.tasks.set('t-1', {
      id: 't-1',
      userId: 'user-1',
      title: 'Task 1',
      status: 'todo',
      priority: 'medium',
      tags: [],
      linkedNoteIds: [],
      revision: 1,
      createdAt: NOW,
      updatedAt: NOW,
    });
    state.stores.calendar_events.set('ev-1', {
      id: 'ev-1',
      userId: 'user-1',
      title: 'Lecture',
      startAt: '2026-12-20T10:00:00.000Z',
      endAt: '2026-12-20T11:00:00.000Z',
      allDay: false,
      category: 'study',
      linkedNoteIds: [],
      linkedTaskIds: [],
      revision: 1,
      createdAt: NOW,
      updatedAt: NOW,
    });
    state.stores.habits.set('h-1', {
      id: 'h-1',
      userId: 'user-1',
      title: 'Read 30m',
      category: 'Study',
      frequency: 'daily',
      targetDays: [0, 1, 2, 3, 4, 5, 6],
      accentColor: 'sage',
      sortOrder: 0,
      isArchived: false,
      createdAt: NOW,
      updatedAt: NOW,
    });
    state.stores.habit_logs.set('hl-1', {
      id: 'hl-1',
      habitId: 'h-1',
      userId: 'user-1',
      completedDate: '2026-12-20',
      createdAt: NOW,
    });
    state.stores.focus_sessions.set('fs-1', {
      id: 'fs-1',
      userId: 'user-1',
      taskId: 't-1',
      taskTitle: 'Task 1',
      durationMinutes: 25,
      completedAt: NOW,
    });
    state.stores.skills.set('sk-1', {
      id: 'sk-1',
      name: 'Rust',
      icon: 'book-open',
      color: 'sage',
      order_index: 0,
      created_at: NOW,
      updated_at: NOW,
      deleted_at: null,
    });
    state.stores.skill_topics.set('st-1', {
      id: 'st-1',
      skill_id: 'sk-1',
      section_name: 'Basics',
      title: 'Ownership',
      progress_note: null,
      is_completed: true,
      completed_at: NOW,
      order_index: 0,
      created_at: NOW,
      updated_at: NOW,
      deleted_at: null,
    });

    const { blob, manifest } = await buildFullBackupZipBlob();
    expect(manifest.schemaVersion).toBe(NEXUS_BACKUP_SCHEMA_VERSION);
    expect(manifest.counts).toMatchObject({
      folders: 1,
      notes: 1,
      attachments: 1,
      tasks: 1,
      calendarEvents: 1,
      habits: 1,
      habitLogs: 1,
      focusSessions: 1,
      skills: 1,
      skillTopics: 1,
    });

    state.reset();
    const summary = await restoreBackupArchive(await blob.arrayBuffer(), 'merge');
    expect(summary.habitsRestored).toBe(1);
    expect(summary.habitLogsRestored).toBe(1);
    expect(summary.focusSessionsRestored).toBe(1);
    expect(summary.skillsRestored).toBe(1);
    expect(summary.skillTopicsRestored).toBe(1);
    expect(state.stores.habits.size).toBe(1);
    expect(state.stores.habit_logs.size).toBe(1);
    expect(state.stores.focus_sessions.size).toBe(1);
    expect(state.stores.skills.size).toBe(1);
    expect(state.stores.skill_topics.size).toBe(1);
  });

  it('remains backward compatible with v1 backup archives', async () => {
    const zip = new JSZip();
    zip.file(
      'manifest.json',
      JSON.stringify({
        format: NEXUS_BACKUP_FORMAT,
        schemaVersion: 1,
        appVersion: '0.1.0',
        exportedAt: NOW,
        counts: { notes: 0, folders: 0, attachments: 0, tasks: 0, calendarEvents: 0 },
      }),
    );
    zip.file('data/folders.json', '[]');
    zip.file('data/notes.json', '[]');
    zip.file('data/tasks.json', '[]');
    zip.file('data/calendar_events.json', '[]');
    zip.file('data/attachments.json', '[]');

    const bytes = await zip.generateAsync({ type: 'uint8array' });
    const inspected = await inspectBackupArchive(bytes);
    expect(inspected.habits).toEqual([]);
    expect(inspected.habitLogs).toEqual([]);
    expect(inspected.focusSessions).toEqual([]);
    expect(inspected.skills).toEqual([]);
    expect(inspected.skillTopics).toEqual([]);
  });

  it('reads Local Workspace attachments on export and blocks Cloud DB restore when Local Workspace is active', async () => {
    // Cloud DB has a cloud-only attachment and note
    state.stores.attachments.set('cloud-att', {
      id: 'cloud-att',
      noteId: 'n-local',
      fileName: 'cloud-secret.png',
      mimeType: 'image/png',
      size: 4,
      data: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' }),
      createdAt: NOW,
    });
    state.stores.notes.set('n-local', {
      id: 'n-local',
      folderId: null,
      title: 'Local Note',
      content: 'hi',
      isFavorite: false,
      isDaily: false,
      revision: 1,
      createdAt: NOW,
      updatedAt: NOW,
    });
    state.localAttachments.push({
      id: 'local-att',
      noteId: 'n-local',
      fileName: 'local-file.png',
      mimeType: 'image/png',
      size: 4,
      data: new Blob([new Uint8Array([5, 6, 7, 8])], { type: 'image/png' }),
      createdAt: NOW,
    });

    state.setLocal(true);
    const { blob, manifest } = await buildFullBackupZipBlob();
    expect(manifest.counts.attachments).toBe(1);
    const inspected = await inspectBackupArchive(await blob.arrayBuffer());
    expect(inspected.attachmentsMeta.map((a) => a.id)).toEqual(['local-att']);

    await expect(
      restoreBackupArchive(await blob.arrayBuffer(), 'replace'),
    ).rejects.toThrow(/local workspace/i);
    // Cloud DB remains completely untouched
    expect(state.stores.attachments.has('cloud-att')).toBe(true);
  });

  it('clears stale tables and enqueues delete tombstones for removed records in replace mode', async () => {
    state.stores.note_revisions.set('rev-1', { id: 'rev-1' });
    state.stores.drive_note_mappings.set('map-1', { id: 'map-1' });
    state.stores.sync_conflicts.set('cnf-1', { id: 'cnf-1' });
    state.stores.habits.set('h-removed', {
      id: 'h-removed',
      userId: 'user-1',
      title: 'Old habit',
      category: 'Study',
      frequency: 'daily',
      targetDays: [0, 1, 2, 3, 4, 5, 6],
      accentColor: 'sage',
      sortOrder: 0,
      isArchived: false,
      createdAt: NOW,
      updatedAt: NOW,
    });
    state.stores.tasks.set('t-removed', {
      id: 't-removed',
      userId: 'user-1',
      title: 'Old task',
      status: 'todo',
      priority: 'low',
      tags: [],
      linkedNoteIds: [],
      revision: 2,
      createdAt: NOW,
      updatedAt: NOW,
    });
    state.stores.skills.set('sk-removed', {
      id: 'sk-removed',
      name: 'Old skill',
      icon: 'book-open',
      color: 'sage',
      order_index: 0,
      created_at: NOW,
      updated_at: NOW,
      deleted_at: null,
    });

    const emptyBackup = await buildFullBackupZipBlob({
      folders: [],
      notes: [],
      attachments: [],
      tasks: [],
      calendarEvents: [],
      habits: [],
      habitLogs: [],
      focusSessions: [],
      skills: [],
      skillTopics: [],
    });

    await restoreBackupArchive(await emptyBackup.blob.arrayBuffer(), 'replace');

    expect(state.stores.note_revisions.size).toBe(0);
    expect(state.stores.drive_note_mappings.size).toBe(0);
    expect(state.stores.sync_conflicts.size).toBe(0);
    expect(state.stores.habits.size).toBe(0);
    expect(state.stores.tasks.get('t-removed')?.deletedAt).toBeDefined();
    expect(state.stores.skills.get('sk-removed')?.deleted_at).toBeTruthy();

    const deletes = Array.from(state.stores.sync_changes.values()).filter(
      (c) => c.operation === 'delete',
    );
    expect(deletes.map((d) => `${d.entityType}:${d.entityId}`).sort()).toEqual([
      'habit:h-removed',
      'skills:sk-removed',
      'task:t-removed',
    ]);
  });
});
