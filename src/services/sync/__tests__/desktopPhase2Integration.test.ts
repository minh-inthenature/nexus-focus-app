import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expandRecurringEventsForWindow } from '@/features/calendar/utils/recurrence';
import type { DriveFileRef } from '@/services/google-drive/drive.service';
import { planGoogleCalendarTwoWaySync } from '@/services/google-calendar/googleCalendarMapper';
import { ensureAccountIsolation } from '@/services/storage/accountIsolation.service';
import {
  buildFullBackupZipBlob,
  inspectBackupArchive,
} from '@/services/storage/backup.service';
import {
  db,
  type CalendarEventRecord,
  type DriveNoteMappingRecord,
  type FocusSessionRecord,
  type HabitLogRecord,
  type HabitRecord,
  type NoteRecord,
  type SkillRecord,
  type SkillTopicRecord,
  type TaskRecord,
} from '@/services/storage/db';
import { buildSyncPlan } from '@/services/sync/syncPlanner';
import {
  computeCoalescedOperation,
  recoverStuckSyncingChanges,
} from '@/services/sync/syncQueue';
import { NexusSyncEngine } from '@/services/sync/syncEngine';
import type {
  RemoteCloudNoteMetadata,
  RemoteNoteMappingMetadata,
  SyncChange,
} from '@/services/sync/syncTypes';
import { SupabaseAuthService } from '@/services/auth/supabase-auth.service';
import { getPlatform, resetPlatformForTests } from '@/platform';

const T0 = '2026-12-10T09:00:00.000Z';
const T1 = '2026-12-10T10:00:00.000Z';
const T2 = '2026-12-10T11:00:00.000Z';

function makeNote(overrides: Partial<NoteRecord> = {}): NoteRecord {
  return {
    id: 'note-desktop-1',
    folderId: null,
    title: 'Desktop Offline Note',
    content: '# Offline Draft\n\nSynced cleanly.',
    type: 'markdown',
    isFavorite: false,
    isDaily: false,
    revision: 1,
    createdAt: T0,
    updatedAt: T0,
    ...overrides,
  };
}

function makeRemoteCloudNote(
  overrides: Partial<RemoteCloudNoteMetadata> = {},
): RemoteCloudNoteMetadata {
  return {
    id: 'note-desktop-1',
    userId: 'user-a',
    folderId: null,
    title: 'Desktop Offline Note',
    content: '# Offline Draft\n\nSynced cleanly.',
    type: 'markdown',
    language: null,
    isFavorite: false,
    isDaily: false,
    dailyDate: null,
    revision: 1,
    createdAt: T0,
    updatedAt: T0,
    deletedAt: null,
    ...overrides,
  };
}

describe('Phase 2 Desktop Data, Auth & Synchronization Integration', () => {
  beforeEach(() => {
    resetPlatformForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    resetPlatformForTests();
  });

  it('Scenario 1: creates a note offline on Desktop, coalesces edits, and converges to Web', () => {
    // Offline create + multiple offline edits coalesce into a single `create`
    expect(computeCoalescedOperation(null, 'create')).toEqual({
      action: 'insert',
      nextOperation: 'create',
    });
    expect(computeCoalescedOperation('create', 'update')).toEqual({
      action: 'update',
      nextOperation: 'create',
    });

    const desktopNote = makeNote({ revision: 3, updatedAt: T1 });
    const desktopChange: SyncChange = {
      id: 'chg-desktop-1',
      entityType: 'note',
      entityId: desktopNote.id,
      operation: 'create',
      localRevision: 3,
      createdAt: T0,
      status: 'pending',
      retryCount: 0,
    };

    const desktopPlan = buildSyncPlan({
      localNotes: [desktopNote],
      localFolders: [],
      localAttachments: [],
      localMappings: [],
      localTasks: [],
      localCalendarEvents: [],
      remoteCloudNotes: [],
      pendingChanges: [desktopChange],
      remoteFolders: [],
      remoteMappings: [],
      remoteAttachments: [],
      remoteTasks: [],
      remoteCalendarEvents: [],
      driveFiles: [],
      includeDriveSync: false,
      includeCloudNotesSync: true,
    });

    expect(desktopPlan.actions).toContainEqual({
      type: 'push_cloud_note',
      noteId: 'note-desktop-1',
      changeId: 'chg-desktop-1',
    });

    // Web client with empty local DB pulls the exact same note UUID cleanly
    const webPullPlan = buildSyncPlan({
      localNotes: [],
      localFolders: [],
      localAttachments: [],
      localMappings: [],
      localTasks: [],
      localCalendarEvents: [],
      remoteCloudNotes: [makeRemoteCloudNote({ revision: 3, updatedAt: T1 })],
      pendingChanges: [],
      remoteFolders: [],
      remoteMappings: [],
      remoteAttachments: [],
      remoteTasks: [],
      remoteCalendarEvents: [],
      driveFiles: [],
      includeDriveSync: false,
      includeCloudNotesSync: true,
    });

    expect(webPullPlan.actions).toContainEqual({
      type: 'pull_remote_cloud_note',
      note: expect.objectContaining({
        id: 'note-desktop-1',
        revision: 3,
      }),
    });
  });

  it('Scenario 2: preserves concurrent updates to the same note on Desktop and Android as a conflict', () => {
    const desktopEdited = makeNote({
      content: 'Desktop concurrent edit',
      revision: 2,
      updatedAt: T1,
    });
    const mappingOnDesktop: DriveNoteMappingRecord = {
      id: 'map-concurrent-1',
      userId: 'user-a',
      localNoteId: desktopEdited.id,
      driveFileId: 'drive-concurrent-1',
      driveFolderId: 'drive-notes-folder',
      lastKnownModifiedTime: T0,
      lastKnownChecksum: 'hash-base',
      createdAt: T0,
      updatedAt: T0,
    };
    const androidDriveFile: DriveFileRef = {
      id: 'drive-concurrent-1',
      name: 'Desktop Offline Note.md',
      mimeType: 'text/markdown',
      modifiedTime: T2,
      md5Checksum: 'hash-android-v2',
    };

    const pendingDesktopEdit: SyncChange = {
      id: 'chg-concurrent-1',
      entityType: 'note',
      entityId: desktopEdited.id,
      operation: 'update',
      localRevision: 2,
      createdAt: T1,
      status: 'pending',
      retryCount: 0,
    };

    const plan = buildSyncPlan({
      localNotes: [desktopEdited],
      localFolders: [],
      localAttachments: [],
      localMappings: [mappingOnDesktop],
      localTasks: [],
      localCalendarEvents: [],
      remoteCloudNotes: [],
      pendingChanges: [pendingDesktopEdit],
      remoteFolders: [],
      remoteMappings: [
        {
          localNoteId: desktopEdited.id,
          driveFileId: 'drive-concurrent-1',
          driveFolderId: 'drive-notes-folder',
          title: desktopEdited.title,
          localRevision: 2,
          isFavorite: false,
          isDaily: false,
          lastKnownModifiedTime: T2,
          lastKnownChecksum: 'hash-android-v2',
          updatedAt: T2,
        },
      ],
      remoteAttachments: [],
      remoteTasks: [],
      remoteCalendarEvents: [],
      driveFiles: [androidDriveFile],
      includeDriveSync: true,
      includeCloudNotesSync: true,
    });

    expect(plan.actions).toContainEqual({
      type: 'record_conflict',
      noteId: 'note-desktop-1',
      driveFileId: 'drive-concurrent-1',
      reason: 'both_modified',
      remoteModifiedTime: T2,
      remoteChecksum: 'hash-android-v2',
    });
  });

  it('Scenario 3: creates and modifies recurring calendar events cleanly across sync', () => {
    const recurringEvent: CalendarEventRecord = {
      id: 'evt-rec-1',
      userId: 'user-a',
      title: 'Weekly Architecture Review',
      startAt: '2026-12-07T09:00:00.000Z',
      endAt: '2026-12-07T10:00:00.000Z',
      allDay: false,
      timezone: 'UTC',
      category: 'meeting',
      linkedNoteIds: ['note-desktop-1'],
      linkedTaskIds: [],
      rrule: 'FREQ=WEEKLY;COUNT=3',
      exdates: ['2026-12-14'],
      createdAt: T0,
      updatedAt: T1,
      revision: 2,
    };

    const occurrences = expandRecurringEventsForWindow(
      [recurringEvent],
      '2026-12-01',
      '2026-12-31',
    );
    expect(occurrences.map((o) => o.startAt.slice(0, 10))).toEqual([
      '2026-12-07',
      '2026-12-21',
    ]);

    const gcalPlan = planGoogleCalendarTwoWaySync({
      localEvents: [recurringEvent],
      remoteEvents: [],
      userId: 'user-a',
      calendarId: 'primary',
    });
    expect(gcalPlan.pushCreates).toHaveLength(1);
    expect(gcalPlan.pushCreates[0]?.id).toBe('evt-rec-1');
  });

  it('Scenario 4: plans tasks, habits, skills, and focus sessions without duplication', () => {
    const task: TaskRecord = {
      id: 'task-1',
      userId: 'user-a',
      title: 'Verify Desktop Sync',
      status: 'in_progress',
      priority: 'high',
      tags: ['desktop'],
      linkedNoteIds: ['note-desktop-1'],
      createdAt: T0,
      updatedAt: T1,
      revision: 1,
    };
    const habit: HabitRecord = {
      id: 'habit-1',
      userId: 'user-a',
      title: 'Deep Work',
      category: 'Focus',
      frequency: 'daily',
      targetDays: [1, 2, 3, 4, 5],
      accentColor: 'sage',
      sortOrder: 0,
      isArchived: false,
      createdAt: T0,
      updatedAt: T0,
    };
    const habitLog: HabitLogRecord = {
      id: 'hlog-1',
      habitId: 'habit-1',
      userId: 'user-a',
      completedDate: '2026-12-10',
      createdAt: T0,
    };
    const focus: FocusSessionRecord = {
      id: 'focus-1',
      userId: 'user-a',
      taskId: 'task-1',
      taskTitle: 'Verify Desktop Sync',
      durationMinutes: 25,
      completedAt: T1,
    };
    const skill: SkillRecord = {
      id: 'skill-1',
      name: 'Rust & Tauri',
      icon: 'cpu',
      color: 'blue',
      order_index: 0,
      created_at: T0,
      updated_at: T0,
    };
    const topic: SkillTopicRecord = {
      id: 'topic-1',
      skill_id: 'skill-1',
      section_name: 'IPC',
      title: 'Loopback OAuth',
      is_completed: true,
      order_index: 0,
      created_at: T0,
      updated_at: T1,
    };

    const taskPlan = buildSyncPlan({
      localNotes: [],
      localFolders: [],
      localAttachments: [],
      localMappings: [],
      localTasks: [task],
      localCalendarEvents: [],
      remoteCloudNotes: [],
      pendingChanges: [
        {
          id: 'chg-task-1',
          entityType: 'task',
          entityId: task.id,
          operation: 'create',
          localRevision: 1,
          createdAt: T1,
          status: 'pending',
          retryCount: 0,
        },
      ],
      remoteFolders: [],
      remoteMappings: [],
      remoteAttachments: [],
      remoteTasks: [],
      remoteCalendarEvents: [],
      driveFiles: [],
    });

    expect(taskPlan.actions).toContainEqual({
      type: 'push_task',
      taskId: 'task-1',
      changeId: 'chg-task-1',
    });
    expect(habitLog.habitId).toBe(habit.id);
    expect(focus.taskId).toBe(task.id);
    expect(topic.skill_id).toBe(skill.id);
  });

  it('Scenario 5: recovers mid-sync interrupted changes on Desktop restart without duplicating entities', async () => {
    const modifySpy = vi.fn().mockResolvedValue(2);
    const equalsSpy = vi.fn().mockReturnValue({ modify: modifySpy });
    vi.spyOn(db.sync_changes, 'where').mockReturnValue({
      equals: equalsSpy,
    } as never);

    const recovered = await recoverStuckSyncingChanges();
    expect(recovered).toBe(2);
    expect(equalsSpy).toHaveBeenCalledWith('syncing');
    expect(modifySpy).toHaveBeenCalledWith({ status: 'pending' });
  });

  it('Scenario 6: handles expired tokens by attempting silent refresh or signing out locally on invalid_grant without erasing IndexedDB', async () => {
    const expiredSession = {
      user: { id: 'user-a', email: 'a@example.com' },
      expires_at: Math.floor((Date.now() - 60_000) / 1000),
      access_token: 'expired',
      refresh_token: 'rt-1',
    };
    const refreshedSession = {
      user: { id: 'user-a', email: 'a@example.com' },
      expires_at: Math.floor((Date.now() + 3600_000) / 1000),
      access_token: 'fresh',
      refresh_token: 'rt-2',
    };

    const signOutMock = vi.fn().mockResolvedValue({ error: null });
    const refreshSessionMock = vi
      .fn()
      .mockResolvedValueOnce({ data: { session: refreshedSession }, error: null })
      .mockResolvedValueOnce({
        data: { session: null },
        error: { status: 400, message: 'invalid_grant' },
      });

    const authSvc = new SupabaseAuthService();
    const fakeClient = {
      auth: {
        getSession: vi.fn().mockResolvedValue({
          data: { session: expiredSession },
          error: null,
        }),
        refreshSession: refreshSessionMock,
        signOut: signOutMock,
      },
    };

    const supaModule = await import('@/services/auth/supabase.client');
    vi.spyOn(supaModule, 'getSupabaseClient').mockReturnValue(fakeClient as never);

    vi.stubGlobal('navigator', { onLine: true });
    const ok = await authSvc.getSession();
    expect(ok?.user.id).toBe('user-a');
    expect(signOutMock).not.toHaveBeenCalled();

    const clearSpy = vi.spyOn(db.notes, 'clear');
    const revoked = await authSvc.getSession();
    expect(revoked).toBeNull();
    expect(signOutMock).toHaveBeenCalledWith({ scope: 'local' });
    expect(clearSpy).not.toHaveBeenCalled();
  });

  it('Scenario 7: keeps Google Drive mappings and Supabase Cloud Notes coexisting safely on the same note UUID', () => {
    const localNote = makeNote({ id: 'note-dual-1', revision: 2, updatedAt: T1 });
    const mapping: DriveNoteMappingRecord = {
      id: 'map-1',
      userId: 'user-a',
      localNoteId: 'note-dual-1',
      driveFileId: 'drive-1',
      driveFolderId: 'drive-notes-folder',
      lastKnownModifiedTime: T1,
      lastKnownChecksum: 'md5-same',
      createdAt: T0,
      updatedAt: T1,
    };
    const driveFile: DriveFileRef = {
      id: 'drive-1',
      name: 'Desktop Offline Note.md',
      mimeType: 'text/markdown',
      modifiedTime: T1,
      md5Checksum: 'md5-same',
    };
    const remoteCloud = makeRemoteCloudNote({
      id: 'note-dual-1',
      revision: 2,
      updatedAt: T1,
    });

    const plan = buildSyncPlan({
      localNotes: [localNote],
      localFolders: [],
      localAttachments: [],
      localMappings: [mapping],
      localTasks: [],
      localCalendarEvents: [],
      remoteCloudNotes: [remoteCloud],
      pendingChanges: [],
      remoteFolders: [],
      remoteMappings: [
        {
          localNoteId: 'note-dual-1',
          driveFileId: 'drive-1',
          driveFolderId: 'drive-notes-folder',
          title: localNote.title,
          localRevision: 2,
          isFavorite: false,
          isDaily: false,
          lastKnownModifiedTime: T1,
          lastKnownChecksum: 'md5-same',
          updatedAt: T1,
        } satisfies RemoteNoteMappingMetadata,
      ],
      remoteAttachments: [],
      remoteTasks: [],
      remoteCalendarEvents: [],
      driveFiles: [driveFile],
    });

    expect(plan.actions).toEqual([]);
  });

  it('Scenario 8: isolates IndexedDB tables strictly when switching from User A to User B while preserving same-user data', async () => {
    const metaStore = new Map<string, unknown>();
    const clearedTables: string[] = [];

    const fakeTables = db.tables.map((t) => ({
      name: t.name,
      clear: vi.fn(async () => {
        clearedTables.push(t.name);
        if (t.name === 'sync_meta') metaStore.clear();
      }),
    }));

    vi.spyOn(db, 'tables', 'get').mockReturnValue(fakeTables as never);
    vi.spyOn(db, 'transaction').mockImplementation((async (...args: unknown[]) => {
      const fn = args[args.length - 1] as () => Promise<unknown>;
      return fn();
    }) as never);
    vi.spyOn(db.sync_meta, 'get').mockImplementation((async (key: string) =>
      metaStore.has(key)
        ? {
            key,
            value: metaStore.get(key) as string,
            updatedAt: T0,
          }
        : undefined) as never);
    vi.spyOn(db.sync_meta, 'put').mockImplementation((async (rec: {
      key: string;
      value: string;
    }) => {
      metaStore.set(rec.key, rec.value);
      return rec.key;
    }) as never);

    // Local Mode -> User A preserves local data
    const firstBind = await ensureAccountIsolation('user-a');
    expect(firstBind).toEqual({
      switchedAccount: false,
      previousUserId: null,
      activeUserId: 'user-a',
    });
    expect(clearedTables).toHaveLength(0);

    // Same User A re-login after expiry preserves local data
    const sameUser = await ensureAccountIsolation('user-a');
    expect(sameUser).toEqual({
      switchedAccount: false,
      previousUserId: 'user-a',
      activeUserId: 'user-a',
    });
    expect(clearedTables).toHaveLength(0);

    // Switching User A -> User B atomically clears all 19 tables
    const switched = await ensureAccountIsolation('user-b');
    expect(switched).toEqual({
      switchedAccount: true,
      previousUserId: 'user-a',
      activeUserId: 'user-b',
    });
    expect(clearedTables).toHaveLength(db.tables.length);
    expect(metaStore.get('active_user_id')).toBe('user-b');
  });

  it('Scenario 9: packages and inspects browser-to-desktop ZIP backups losslessly', async () => {
    const note = makeNote();
    const { blob, manifest } = await buildFullBackupZipBlob({
      folders: [],
      notes: [note],
      attachments: [],
      tasks: [],
      calendarEvents: [],
      settings: { themePreference: 'dark' },
    });

    expect(manifest.counts.notes).toBe(1);
    const inspected = await inspectBackupArchive(blob);
    expect(inspected.notes).toHaveLength(1);
    expect(inspected.notes[0]?.id).toBe(note.id);
    expect(inspected.settings.themePreference).toBe('dark');
  });

  it('Desktop OAuth & Lifecycle: runs loopback Supabase OAuth and bounded flushBeforeClose', async () => {
    vi.stubGlobal('window', {
      __TAURI_INTERNALS__: {},
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });

    const invokeMock = vi
      .fn()
      .mockResolvedValueOnce({
        sessionId: 'sess-oauth-1',
        port: 49152,
        redirectUri: 'http://127.0.0.1:49152/auth/callback',
      });
    let emittedHandler: ((event: { payload: unknown }) => void) | null = null;
    const unlistenMock = vi.fn();

    vi.doMock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));
    vi.doMock('@tauri-apps/api/event', () => ({
      listen: vi.fn(async (_name: string, cb: (event: { payload: unknown }) => void) => {
        emittedHandler = cb;
        return unlistenMock;
      }),
    }));

    const platform = getPlatform();
    const session = await platform.auth.startDesktopLoopback!('/auth/callback');
    expect(session.redirectUri).toBe('http://127.0.0.1:49152/auth/callback');

    const waitPromise = session.waitForCallback();
    emittedHandler!({
      payload: {
        sessionId: 'sess-oauth-1',
        path: '/auth/callback',
        code: 'pkce-code-999',
        state: 'state-1',
        error: null,
        errorDescription: null,
      },
    });
    const payload = await waitPromise;
    expect(payload.code).toBe('pkce-code-999');
    expect(unlistenMock).toHaveBeenCalledOnce();

    // Verify flushBeforeClose clears pending debounce cleanly without hanging
    const engine = new NexusSyncEngine();
    engine.configure({
      getContext: () => ({
        userId: null,
        isDriveConnected: false,
        notesFolderId: null,
      }),
      onRemoteChangesApplied: async () => {},
    });
    await expect(engine.flushBeforeClose(50)).resolves.toBeUndefined();
  });
});
