import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPlatform, resetPlatformForTests } from '@/platform';
import type {
  LocalAttachmentDataDto,
  LocalAttachmentMetaDto,
  LocalCreateNoteInput,
  LocalFolderDto,
  LocalNoteDto,
  LocalNoteUpdateResult,
  LocalWorkspaceAdapter,
  LocalWorkspaceEntityTable,
  LocalWorkspaceInfo,
} from '@/platform/types';
import { db } from '@/services/storage/db';
import {
  createFolder,
  deleteFolder,
  listFolders,
  renameFolder,
} from '@/services/storage/folders.repository';
import {
  createNote,
  deleteNote,
  getBacklinks,
  listNotes,
  listTagsAndMappings,
  moveNote,
  renameNote,
  updateNoteContent,
} from '@/services/storage/notes.repository';
import { createTask, listTasks } from '@/services/storage/tasks.repository';
import {
  createCalendarEvent,
  listCalendarEvents,
} from '@/services/storage/calendarEvents.repository';
import {
  createHabit,
  listHabitLogs,
  listHabits,
  toggleHabitLog,
} from '@/services/storage/habits.repository';
import {
  createFocusSession,
  listFocusSessions,
} from '@/services/storage/focusSessions.repository';
import {
  addTopic,
  createSkill,
  listSkillTopics,
  listSkills,
} from '@/services/storage/skills.repository';
import { attachmentService } from '@/services/storage/attachment.service';
import {
  clearLocalNoteHashCache,
  LOCAL_EXTERNAL_CONFLICT_ERROR,
  localForceSaveNoteContent,
} from '@/services/storage/localWorkspace.repository';
import {
  isLocalWorkspaceActive,
  resetWorkspaceRestoreForTests,
  setWorkspaceChangedHandler,
  useWorkspaceStore,
} from '@/stores/useWorkspaceStore';

interface FakeDiskHarness {
  adapter: LocalWorkspaceAdapter;
  simulateExternalEdit: (noteId: string, newContent: string) => void;
  openedRoots: string[];
  closeCount: number;
}

function simpleHash(content: string): string {
  let h = 2166136261;
  for (let i = 0; i < content.length; i += 1) {
    h ^= content.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function createFakeLocalWorkspaceHarness(): FakeDiskHarness {
  let activeInfo: LocalWorkspaceInfo | null = null;
  let folders: LocalFolderDto[] = [];
  let notes: LocalNoteDto[] = [];
  const attachments = new Map<string, LocalAttachmentDataDto>();
  const entities = new Map<LocalWorkspaceEntityTable, Map<string, string>>();
  const fsListeners = new Set<(e: { workspaceId: string; kind: string; paths: string[] }) => void>();
  const openedRoots: string[] = [];
  let closeCount = 0;
  let seq = 1;

  const ensureTable = (table: LocalWorkspaceEntityTable) => {
    let map = entities.get(table);
    if (!map) {
      map = new Map();
      entities.set(table, map);
    }
    return map;
  };

  const nowIso = () => new Date().toISOString();

  const adapter: LocalWorkspaceAdapter = {
    async create(rootPath: string, name?: string) {
      openedRoots.push(rootPath);
      activeInfo = {
        id: `ws-${seq++}`,
        name: name?.trim() || rootPath.split(/[/\\]/).pop() || 'Local Workspace',
        rootPath,
        schemaVersion: 1,
        createdAt: nowIso(),
        noteCount: notes.length,
        folderCount: folders.length,
      };
      return activeInfo;
    },
    async open(rootPath: string) {
      openedRoots.push(rootPath);
      activeInfo = {
        id: `ws-${seq++}`,
        name: rootPath.split(/[/\\]/).pop() || 'Opened Folder',
        rootPath,
        schemaVersion: 1,
        createdAt: nowIso(),
        noteCount: notes.length,
        folderCount: folders.length,
      };
      return activeInfo;
    },
    async close() {
      closeCount += 1;
      activeInfo = null;
    },
    async reconcile() {
      return {
        addedFolders: 0,
        removedFolders: 0,
        addedNotes: 0,
        updatedNotes: 0,
        removedNotes: 0,
      };
    },
    async startWatch() {},
    async stopWatch() {},
    listenFsEvents(handler) {
      fsListeners.add(handler);
      return () => {
        fsListeners.delete(handler);
      };
    },
    async listFolders() {
      return [...folders];
    },
    async createFolder(name: string, parentId?: string | null) {
      const parent = folders.find((f) => f.id === parentId);
      const relPath = parent ? `${parent.relPath}/${name}` : name;
      const dto: LocalFolderDto = {
        id: `fld-${seq++}`,
        name,
        parentId: parentId ?? null,
        relPath,
        skillId: null,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
      folders.push(dto);
      return dto;
    },
    async renameFolder(folderId: string, newName: string) {
      const idx = folders.findIndex((f) => f.id === folderId);
      const cur = folders[idx]!;
      const updated: LocalFolderDto = {
        ...cur,
        name: newName,
        relPath: cur.parentId ? `${cur.relPath.split('/').slice(0, -1).join('/')}/${newName}` : newName,
        updatedAt: nowIso(),
      };
      folders[idx] = updated;
      return updated;
    },
    async deleteFolder(folderId: string) {
      folders = folders.filter((f) => f.id !== folderId);
      notes = notes.filter((n) => n.folderId !== folderId);
    },
    async setFolderSkill(folderId: string, skillId: string | null) {
      const idx = folders.findIndex((f) => f.id === folderId);
      const updated: LocalFolderDto = { ...folders[idx]!, skillId, updatedAt: nowIso() };
      folders[idx] = updated;
      return updated;
    },
    async listNotes() {
      return [...notes];
    },
    async getNote(noteId: string) {
      return notes.find((n) => n.id === noteId) ?? null;
    },
    async createNote(input: LocalCreateNoteInput) {
      const now = nowIso();
      const dto: LocalNoteDto = {
        id: `note-${seq++}`,
        folderId: input.folderId ?? null,
        relPath: `${input.title}.md`,
        title: input.title,
        content: input.content,
        type: input.type ?? 'markdown',
        language: input.language ?? null,
        isFavorite: false,
        isDaily: Boolean(input.isDaily),
        dailyDate: input.dailyDate ?? null,
        revision: 1,
        mtimeMs: Date.now(),
        contentHash: simpleHash(input.content),
        createdAt: now,
        updatedAt: now,
      };
      notes.push(dto);
      return dto;
    },
    async updateNoteContent(noteId: string, content: string, options) {
      const idx = notes.findIndex((n) => n.id === noteId);
      const existing = notes[idx]!;
      if (
        !options?.force &&
        options?.expectedHash &&
        options.expectedHash !== existing.contentHash
      ) {
        const res: LocalNoteUpdateResult = {
          status: 'conflict',
          note: existing,
          diskContent: existing.content,
          diskHash: existing.contentHash,
          diskMtimeMs: existing.mtimeMs,
        };
        return res;
      }
      const next: LocalNoteDto = {
        ...existing,
        content,
        revision: existing.revision + 1,
        mtimeMs: Date.now(),
        contentHash: simpleHash(content),
        updatedAt: nowIso(),
      };
      notes[idx] = next;
      return {
        status: 'ok',
        note: next,
        diskContent: null,
        diskHash: null,
        diskMtimeMs: null,
      };
    },
    async renameNote(noteId: string, newTitle: string) {
      const idx = notes.findIndex((n) => n.id === noteId);
      const existing = notes[idx]!;
      const next: LocalNoteDto = {
        ...existing,
        title: newTitle,
        relPath: `${newTitle}.md`,
        revision: existing.revision + 1,
        updatedAt: nowIso(),
      };
      notes[idx] = next;
      return next;
    },
    async moveNote(noteId: string, targetFolderId: string | null) {
      const idx = notes.findIndex((n) => n.id === noteId);
      const existing = notes[idx]!;
      const next: LocalNoteDto = {
        ...existing,
        folderId: targetFolderId,
        revision: existing.revision + 1,
        updatedAt: nowIso(),
      };
      notes[idx] = next;
      return next;
    },
    async updateNoteMeta(noteId: string, patch) {
      const idx = notes.findIndex((n) => n.id === noteId);
      const existing = notes[idx]!;
      const next: LocalNoteDto = {
        ...existing,
        isFavorite: patch.isFavorite ?? existing.isFavorite,
        language: patch.language ?? existing.language,
        updatedAt: nowIso(),
      };
      notes[idx] = next;
      return next;
    },
    async deleteNote(noteId: string) {
      notes = notes.filter((n) => n.id !== noteId);
    },
    async saveAttachment(params) {
      const meta: LocalAttachmentMetaDto = {
        id: `att-${seq++}`,
        noteId: params.noteId,
        fileName: params.fileName,
        mimeType: params.mimeType,
        size: params.base64Data.length,
        relPath: `.nexus/attachments/${params.fileName}`,
        createdAt: nowIso(),
      };
      attachments.set(meta.id, { meta, base64Data: params.base64Data });
      return meta;
    },
    async getAttachment(attachmentId: string) {
      return attachments.get(attachmentId) ?? null;
    },
    async listAttachmentsForNote(noteId: string) {
      return Array.from(attachments.values())
        .map((a) => a.meta)
        .filter((m) => m.noteId === noteId);
    },
    async deleteAttachment(attachmentId: string) {
      attachments.delete(attachmentId);
    },
    async listEntities(table: LocalWorkspaceEntityTable) {
      return Array.from(ensureTable(table).values());
    },
    async upsertEntity(params) {
      ensureTable(params.table).set(params.id, params.payloadJson);
    },
    async deleteEntity(table: LocalWorkspaceEntityTable, id: string) {
      ensureTable(table).delete(id);
    },
  };

  return {
    adapter,
    simulateExternalEdit(noteId: string, newContent: string) {
      const idx = notes.findIndex((n) => n.id === noteId);
      if (idx === -1) return;
      const cur = notes[idx]!;
      notes[idx] = {
        ...cur,
        content: newContent,
        contentHash: simpleHash(newContent),
        mtimeMs: Date.now() + 1000,
      };
    },
    openedRoots,
    get closeCount() {
      return closeCount;
    },
  };
}

describe('Phase 7 Dual Workspace Architecture & Isolation', () => {
  let harness: FakeDiskHarness;
  const memStorage = new Map<string, string>();
  const fakeLocalStorage: Storage = {
    get length() {
      return memStorage.size;
    },
    clear: () => memStorage.clear(),
    getItem: (key: string) => memStorage.get(key) ?? null,
    key: (index: number) => Array.from(memStorage.keys())[index] ?? null,
    removeItem: (key: string) => {
      memStorage.delete(key);
    },
    setItem: (key: string, value: string) => {
      memStorage.set(key, String(value));
    },
  };

  beforeEach(() => {
    resetPlatformForTests();
    resetWorkspaceRestoreForTests();
    clearLocalNoteHashCache();
    setWorkspaceChangedHandler(null);
    memStorage.clear();

    harness = createFakeLocalWorkspaceHarness();
    vi.stubGlobal('localStorage', fakeLocalStorage);
    vi.stubGlobal('window', {
      __TAURI_INTERNALS__: { invoke: vi.fn() },
      localStorage: fakeLocalStorage,
    });
    const platform = getPlatform();
    Object.assign(platform.desktop!, { localWorkspace: harness.adapter });

    useWorkspaceStore.setState({
      mode: 'cloud',
      activeLocalWorkspace: null,
      recentWorkspaces: [],
      lastWorkspace: null,
      isSwitching: false,
      isRestoring: false,
      error: null,
      externalConflict: null,
    });
  });

  afterEach(() => {
    setWorkspaceChangedHandler(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    resetPlatformForTests();
  });

  it('routes all repositories to Local Workspace with zero calls to Dexie or sync outbox', async () => {
    const dbTxSpy = vi.spyOn(db, 'transaction');
    const info = await useWorkspaceStore
      .getState()
      .createLocalWorkspace('D:\\Vaults\\Research', 'Research');

    expect(info.name).toBe('Research');
    expect(isLocalWorkspaceActive()).toBe(true);

    // Folders & Notes
    const folder = await createFolder('Papers');
    const renamedFolder = await renameFolder(folder.id, 'Reading');
    expect(renamedFolder.name).toBe('Reading');

    const target = await createNote({
      folderId: folder.id,
      title: 'Attention',
      content: 'Core paper #transformers',
    });
    const linker = await createNote({
      title: 'Reading List',
      content: 'See [[Attention]] next',
    });
    await moveNote(linker.id, folder.id);
    await renameNote(target.id, 'Transformers Paper');

    const allNotes = await listNotes();
    expect(allNotes.map((n) => n.title)).toContain('Transformers Paper');
    expect(await listFolders()).toHaveLength(1);

    const backlinks = await getBacklinks(target.id);
    expect(backlinks.map((b) => b.id)).toContain(linker.id);

    const { tags } = await listTagsAndMappings();
    expect(tags.map((t) => t.name)).toContain('transformers');

    // Attachment round-trip in local workspace
    const blob = new Blob([new TextEncoder().encode('pdf-bytes')], {
      type: 'application/pdf',
    });
    const savedAtt = await attachmentService.saveAttachment(
      blob,
      target.id,
      'paper.pdf',
    );
    expect((await attachmentService.getAttachment(savedAtt.id))?.fileName).toBe(
      'paper.pdf',
    );

    // Structured data: tasks, calendar events, habits, focus sessions, skills
    await createTask({ title: 'Finish summary', linkedNoteIds: [target.id] });
    await createCalendarEvent({
      title: 'Paper Review',
      startAt: '2026-12-20T09:00:00.000Z',
      endAt: '2026-12-20T10:00:00.000Z',
    });
    const habit = await createHabit({ title: 'Read 30 mins' });
    await toggleHabitLog(habit.id, '2026-12-20');
    await createFocusSession({ durationMinutes: 25, taskTitle: 'Deep Read' });
    const skill = await createSkill({ name: 'Deep Learning' });
    await addTopic({ skill_id: skill.id, title: 'Multi-Head Attention' });

    expect(await listTasks()).toHaveLength(1);
    expect(await listCalendarEvents()).toHaveLength(1);
    expect(await listHabits()).toHaveLength(1);
    expect(await listHabitLogs()).toHaveLength(1);
    expect(await listFocusSessions()).toHaveLength(1);
    expect(await listSkills()).toHaveLength(1);
    expect(await listSkillTopics(skill.id)).toHaveLength(1);

    // Clean delete inside local workspace
    await deleteNote(linker.id);
    await deleteFolder(folder.id, 'delete-all');

    // CRITICAL ISOLATION CHECK: Dexie transaction was NEVER touched (0 calls)
    expect(dbTxSpy).not.toHaveBeenCalled();
  });

  it('never auto-uploads local data when switching to Cloud Workspace and preserves Cloud routing', async () => {
    const dbTxSpy = vi
      .spyOn(db, 'transaction')
      .mockImplementation((() => Promise.resolve()) as unknown as typeof db.transaction);

    await useWorkspaceStore
      .getState()
      .openLocalWorkspace('D:\\Vaults\\PrivateNotes');

    await createNote({ title: 'Local Only Secret', content: 'Keep on disk' });
    await createTask({ title: 'Local Disk Task' });
    expect(dbTxSpy).not.toHaveBeenCalled();

    // Switch back to Cloud Workspace — must NOT upload/enqueue any local notes or tasks
    await useWorkspaceStore.getState().switchToCloudWorkspace();
    expect(isLocalWorkspaceActive()).toBe(false);
    expect(harness.closeCount).toBe(1);
    expect(dbTxSpy).not.toHaveBeenCalled();

    // Subsequent Cloud Workspace writes route back to Dexie transaction path
    await createNote({
      title: 'Cloud Note',
      content: 'Synced later',
    });
    expect(dbTxSpy).toHaveBeenCalledTimes(1);
  });

  it('detects external disk modification conflicts and supports force overwrite', async () => {
    await useWorkspaceStore.getState().openLocalWorkspace('D:\\Vaults\\SyncConflict');

    const created = await createNote({
      title: 'Spec',
      content: 'Initial version',
    });

    // External editor changes disk file behind Nexus's back
    harness.simulateExternalEdit(created.id, 'External disk revision');

    await expect(
      updateNoteContent(created.id, 'My in-app edits'),
    ).rejects.toThrow(LOCAL_EXTERNAL_CONFLICT_ERROR);

    const conflict = useWorkspaceStore.getState().externalConflict;
    expect(conflict).not.toBeNull();
    expect(conflict?.noteId).toBe(created.id);
    expect(conflict?.diskContent).toBe('External disk revision');

    // Disk was NOT overwritten by failed save
    const reloaded = await listNotes();
    expect(reloaded[0]?.content).toBe('External disk revision');

    // Explicit "Keep my edits" force save succeeds and clears conflict
    const forced = await localForceSaveNoteContent(created.id, 'My in-app edits');
    expect(forced.content).toBe('My in-app edits');
    expect(useWorkspaceStore.getState().externalConflict).toBeNull();
  });

  it('remembers recent workspaces, restores the last opened workspace, and disables local mode on Web', async () => {
    await useWorkspaceStore
      .getState()
      .openLocalWorkspace('D:\\Vaults\\Alpha');
    expect(useWorkspaceStore.getState().recentWorkspaces).toHaveLength(1);
    expect(useWorkspaceStore.getState().lastWorkspace).toEqual({
      mode: 'local',
      rootPath: 'D:\\Vaults\\Alpha',
      name: 'Alpha',
    });

    // Simulate fresh boot before activeLocalWorkspace is mounted in Rust
    useWorkspaceStore.setState({
      mode: 'cloud',
      activeLocalWorkspace: null,
    });
    await useWorkspaceStore.getState().restoreLastWorkspace();
    expect(isLocalWorkspaceActive()).toBe(true);
    expect(useWorkspaceStore.getState().activeLocalWorkspace?.rootPath).toBe(
      'D:\\Vaults\\Alpha',
    );

    // Web/Android runtime must always force Cloud Workspace mode
    vi.unstubAllGlobals();
    resetPlatformForTests();
    expect(getPlatform().runtime.isDesktop).toBe(false);
    expect(isLocalWorkspaceActive()).toBe(false);
  });
});
