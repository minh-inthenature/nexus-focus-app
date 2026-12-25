import {
  DEFAULT_EVENT_COLOR,
  getLocalTimezone,
  validateEventRange,
} from '@/features/calendar/utils/calendarDateUtils';
import {
  createEmptyCanvasScene,
  isCanvasFileName,
  serializeCanvasScene,
} from '@/features/notes/utils/canvasNote';
import {
  detectCodeLanguageFromTitle,
  extractCodeTags,
  isMarkdownFileName,
} from '@/features/notes/utils/codeNote';
import {
  extractTags,
  extractWikiLinks,
  formatDailyNoteDate,
  rewriteWikiLinksForRename,
} from '@/features/notes/utils/markdown';
import { isTextFileName } from '@/features/notes/utils/textNote';
import {
  normalizeTaskTags,
  validateTaskDates,
} from '@/features/tasks/utils/taskFilters';
import { getPlatform } from '@/platform';
import type {
  LocalAttachmentMetaDto,
  LocalFolderDto,
  LocalNoteDto,
  LocalWorkspaceAdapter,
  LocalWorkspaceEntityTable,
} from '@/platform/types';
import { habitLogEntityId } from '@/services/sync/habitKeys';
import { useWorkspaceStore } from '@/stores/useWorkspaceStore';
import {
  createUuid,
  type AttachmentRecord,
  type CalendarEventRecord,
  type CodeLanguage,
  type FocusSessionRecord,
  type FolderRecord,
  type HabitAccentColor,
  type HabitCategory,
  type HabitFrequency,
  type HabitLogRecord,
  type HabitRecord,
  type NoteRecord,
  type NoteType,
  type SkillRecord,
  type SkillTopicRecord,
  type TaskPriority,
  type TaskRecord,
  type TaskStatus,
} from './db';
import type { CreateCalendarEventInput, UpdateCalendarEventPatch } from './calendarEvents.repository';
import type { CreateFocusSessionInput } from './focusSessions.repository';
import type { DeleteFolderMode, FolderDescendantStats } from './folders.repository';
import type { CreateHabitInput, UpdateHabitPatch } from './habits.repository';
import type { CreateNoteInput, TagWithCount } from './notes.repository';
import type {
  CreateSkillInput,
  CreateSkillTopicInput,
  UpdateSkillPatch,
  UpdateSkillTopicPatch,
} from './skills.repository';
import type { CreateTaskInput, UpdateTaskPatch } from './tasks.repository';
import { sanitizeAttachmentFileName, validateAttachmentFile } from './attachment.service';

export const LOCAL_EXTERNAL_CONFLICT_ERROR =
  'This note was modified externally on disk. Choose how to resolve the conflict.';

const localNoteHashMap = new Map<string, string>();

export function getLocalNoteHash(noteId: string): string | undefined {
  return localNoteHashMap.get(noteId);
}

export function clearLocalNoteHashCache(): void {
  localNoteHashMap.clear();
}

function getAdapter(): LocalWorkspaceAdapter {
  const adapter = getPlatform().desktop?.localWorkspace;
  if (!adapter) {
    throw new Error('Local workspace adapter is unavailable on this platform.');
  }
  return adapter;
}

function mapLocalNote(dto: LocalNoteDto): NoteRecord {
  localNoteHashMap.set(dto.id, dto.contentHash);
  return {
    id: dto.id,
    folderId: dto.folderId,
    title: dto.title,
    content: dto.content,
    type: dto.type,
    ...(dto.language ? { language: dto.language as CodeLanguage } : {}),
    isFavorite: dto.isFavorite,
    isDaily: dto.isDaily,
    ...(dto.dailyDate ? { dailyDate: dto.dailyDate } : {}),
    revision: dto.revision,
    createdAt: dto.createdAt,
    updatedAt: dto.updatedAt,
  };
}

function mapLocalFolder(dto: LocalFolderDto): FolderRecord {
  return {
    id: dto.id,
    name: dto.name,
    parentId: dto.parentId,
    skill_id: dto.skillId,
    revision: 1,
    createdAt: dto.createdAt,
    updatedAt: dto.updatedAt,
  };
}

function buildLocalFolderPathMap(
  folders: readonly FolderRecord[],
): Map<string, string> {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const cache = new Map<string, string>();

  const resolve = (folderId: string, seen: Set<string>): string => {
    const cached = cache.get(folderId);
    if (cached !== undefined) return cached;
    const folder = byId.get(folderId);
    if (!folder) return '';
    if (seen.has(folderId)) return folder.name;
    seen.add(folderId);
    const full = folder.parentId
      ? `${resolve(folder.parentId, seen)}/${folder.name}`
      : folder.name;
    const normalized = full.replace(/^\/+/, '');
    cache.set(folderId, normalized);
    return normalized;
  };

  for (const folder of folders) {
    resolve(folder.id, new Set());
  }
  return cache;
}

function resolveWikiTargetId(
  targetText: string,
  allNotes: readonly NoteRecord[],
  folderPathMap: ReadonlyMap<string, string>,
): string | null {
  const normalized = targetText.trim().toLowerCase();
  if (!normalized) return null;

  if (normalized.includes('/')) {
    const pathMatches = allNotes.filter((note) => {
      const folderPath = note.folderId
        ? folderPathMap.get(note.folderId) ?? ''
        : '';
      const qualified = folderPath
        ? `${folderPath}/${note.title}`.toLowerCase()
        : note.title.toLowerCase();
      return qualified === normalized;
    });
    if (pathMatches.length === 1 && pathMatches[0]) {
      return pathMatches[0].id;
    }
  }

  const titleMatches = allNotes.filter(
    (note) => note.title.trim().toLowerCase() === normalized,
  );
  if (titleMatches.length === 1 && titleMatches[0]) {
    return titleMatches[0].id;
  }
  return null;
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

// =========================================================================
// Folders
// =========================================================================

export async function localListFolders(): Promise<FolderRecord[]> {
  const dtos = await getAdapter().listFolders();
  return dtos
    .map(mapLocalFolder)
    .sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
    );
}

export async function localCreateFolder(
  name: string,
  parentId: string | null = null,
): Promise<FolderRecord> {
  const dto = await getAdapter().createFolder(
    name.trim() || 'Untitled Folder',
    parentId,
  );
  return mapLocalFolder(dto);
}

export async function localEnsureFolderHierarchy(
  segments: readonly string[],
): Promise<string | null> {
  const clean = segments.map((s) => s.trim()).filter(Boolean);
  if (clean.length === 0) return null;

  let parentId: string | null = null;
  let folders = await localListFolders();

  for (const segment of clean) {
    const existing = folders.find(
      (f) =>
        f.parentId === parentId &&
        f.name.trim().toLowerCase() === segment.toLowerCase(),
    );
    if (existing) {
      parentId = existing.id;
    } else {
      const created = await localCreateFolder(segment, parentId);
      parentId = created.id;
      folders = await localListFolders();
    }
  }
  return parentId;
}

export async function localRenameFolder(
  folderId: string,
  newName: string,
): Promise<FolderRecord> {
  const trimmed = newName.trim();
  if (!trimmed) {
    throw new Error('Folder name cannot be empty.');
  }
  const dto = await getAdapter().renameFolder(folderId, trimmed);
  return mapLocalFolder(dto);
}

export async function localGetFolderDescendantStats(
  folderId: string,
): Promise<FolderDescendantStats> {
  const [folders, notes] = await Promise.all([
    localListFolders(),
    localListNotes(),
  ]);
  const childrenByParent = new Map<string | null, FolderRecord[]>();
  for (const folder of folders) {
    const list = childrenByParent.get(folder.parentId) ?? [];
    list.push(folder);
    childrenByParent.set(folder.parentId, list);
  }
  const descendants = new Set<string>([folderId]);
  const queue = [folderId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const child of childrenByParent.get(cur) ?? []) {
      if (!descendants.has(child.id)) {
        descendants.add(child.id);
        queue.push(child.id);
      }
    }
  }
  const noteCount = notes.filter(
    (n) => n.folderId !== null && descendants.has(n.folderId),
  ).length;
  return {
    subfolderCount: Math.max(0, descendants.size - 1),
    noteCount,
  };
}

export async function localDeleteFolder(
  folderId: string,
  mode: DeleteFolderMode,
): Promise<void> {
  await getAdapter().deleteFolder(
    folderId,
    mode === 'move-to-root' ? 'move_to_root' : 'delete_all',
  );
}

export async function localSetFolderSkill(
  folderId: string,
  skillId: string | null,
): Promise<FolderRecord> {
  const dto = await getAdapter().setFolderSkill(folderId, skillId);
  return mapLocalFolder(dto);
}

// =========================================================================
// Notes
// =========================================================================

export async function localListNotes(): Promise<NoteRecord[]> {
  const dtos = await getAdapter().listNotes();
  return dtos.map(mapLocalNote).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function localGetNoteById(noteId: string): Promise<NoteRecord | null> {
  const dto = await getAdapter().getNote(noteId);
  return dto ? mapLocalNote(dto) : null;
}

export async function localCreateNote(input: CreateNoteInput = {}): Promise<NoteRecord> {
  const rawTitle = input.title?.trim();
  const isCode =
    input.type === 'code' ||
    Boolean(input.language) ||
    (!input.type && Boolean(rawTitle && detectCodeLanguageFromTitle(rawTitle)));
  const isCanvas =
    input.type === 'canvas' ||
    (!input.type && Boolean(rawTitle && isCanvasFileName(rawTitle)));
  const isText =
    input.type === 'text' ||
    (!input.type &&
      !isCode &&
      !isCanvas &&
      Boolean(rawTitle && isTextFileName(rawTitle)));

  const resolvedLanguage: CodeLanguage =
    input.language ??
    (rawTitle ? detectCodeLanguageFromTitle(rawTitle) : null) ??
    'cpp';

  const noteType: NoteType = isCode
    ? 'code'
    : isCanvas
      ? 'canvas'
      : isText
        ? 'text'
        : 'markdown';

  const defaultTitle =
    noteType === 'code'
      ? `Untitled`
      : noteType === 'canvas'
        ? 'Untitled Canvas'
        : noteType === 'text'
          ? 'Untitled'
          : 'Untitled';

  let title = rawTitle || defaultTitle;
  // Strip known extensions so Rust does not double-append extensions (e.g. Foo.md -> Foo.md.md)
  title = title.replace(/\.(canvas\.json|excalidraw|md|markdown|txt|cpp|cc|cxx|hpp|py|c|h|ts|tsx|js|jsx|sql)$/i, '') || defaultTitle;

  if (rawTitle && isMarkdownFileName(rawTitle) && !input.type) {
    title = rawTitle.replace(/\.(md|markdown)$/i, '') || defaultTitle;
  }

  const content =
    input.content !== undefined
      ? input.content
      : noteType === 'canvas'
        ? serializeCanvasScene(createEmptyCanvasScene())
        : '';

  const dto = await getAdapter().createNote({
    folderId: input.folderId ?? null,
    title,
    content,
    type: noteType,
    language: noteType === 'code' ? resolvedLanguage : null,
    isDaily: Boolean(input.isDaily),
    dailyDate: input.dailyDate ?? null,
  });

  return mapLocalNote(dto);
}

export async function localUpdateNoteContent(
  noteId: string,
  content: string,
): Promise<NoteRecord> {
  const expectedHash = localNoteHashMap.get(noteId);
  const res = await getAdapter().updateNoteContent(noteId, content, {
    ...(expectedHash ? { expectedHash } : {}),
    force: false,
  });

  if (res.status === 'conflict') {
    useWorkspaceStore.getState().setExternalConflict({
      noteId,
      localContent: content,
      diskContent: res.diskContent ?? res.note.content,
      diskHash: res.diskHash ?? res.note.contentHash,
      diskMtimeMs: res.diskMtimeMs ?? res.note.mtimeMs,
    });
    throw new Error(LOCAL_EXTERNAL_CONFLICT_ERROR);
  }

  return mapLocalNote(res.note);
}

export async function localForceSaveNoteContent(
  noteId: string,
  content: string,
): Promise<NoteRecord> {
  const res = await getAdapter().updateNoteContent(noteId, content, {
    force: true,
  });
  useWorkspaceStore.getState().setExternalConflict(null);
  return mapLocalNote(res.note);
}

export async function localRenameNote(
  noteId: string,
  newTitle: string,
): Promise<NoteRecord> {
  const trimmed = newTitle.trim();
  if (!trimmed) {
    throw new Error('Note title cannot be empty.');
  }
  const existing = await localGetNoteById(noteId);
  if (!existing) {
    throw new Error('Note not found.');
  }

  const dto = await getAdapter().renameNote(noteId, trimmed);
  const updatedTarget = mapLocalNote(dto);

  if (existing.title.toLowerCase() !== updatedTarget.title.toLowerCase()) {
    const allNotes = await localListNotes();
    const sameTitleCount = allNotes.filter(
      (n) => n.id !== noteId && n.title.trim().toLowerCase() === existing.title.trim().toLowerCase(),
    ).length;

    if (sameTitleCount === 0) {
      for (const candidate of allNotes) {
        if (candidate.id === noteId || candidate.type === 'canvas') continue;
        const rewritten = rewriteWikiLinksForRename(
          candidate.content,
          existing.title,
          updatedTarget.title,
        );
        if (rewritten !== candidate.content) {
          await getAdapter().updateNoteContent(candidate.id, rewritten, {
            force: true,
          });
        }
      }
    }
  }

  return updatedTarget;
}

export async function localMoveNote(
  noteId: string,
  folderId: string | null,
): Promise<NoteRecord> {
  const dto = await getAdapter().moveNote(noteId, folderId);
  return mapLocalNote(dto);
}

export async function localUpdateNoteLanguage(
  noteId: string,
  language: CodeLanguage,
): Promise<NoteRecord> {
  const dto = await getAdapter().updateNoteMeta(noteId, { language });
  return mapLocalNote(dto);
}

export async function localToggleFavoriteNote(noteId: string): Promise<NoteRecord> {
  const existing = await localGetNoteById(noteId);
  if (!existing) {
    throw new Error('Note not found.');
  }
  const dto = await getAdapter().updateNoteMeta(noteId, {
    isFavorite: !existing.isFavorite,
  });
  return mapLocalNote(dto);
}

export async function localDeleteNote(noteId: string): Promise<void> {
  localNoteHashMap.delete(noteId);
  await getAdapter().deleteNote(noteId);
}

export async function localDisambiguateWikiLink(
  sourceNoteId: string,
  oldTargetText: string,
  targetNoteId: string,
): Promise<NoteRecord> {
  const [sourceNote, targetNote, allFolders] = await Promise.all([
    localGetNoteById(sourceNoteId),
    localGetNoteById(targetNoteId),
    localListFolders(),
  ]);
  if (!sourceNote || !targetNote) {
    throw new Error('Source or target note not found.');
  }
  const folderPathMap = buildLocalFolderPathMap(allFolders);
  const folderPath = targetNote.folderId
    ? folderPathMap.get(targetNote.folderId)
    : undefined;
  const qualifiedTarget = folderPath
    ? `${folderPath}/${targetNote.title}`
    : targetNote.title;

  if (qualifiedTarget === oldTargetText) {
    return sourceNote;
  }

  const nextContent = rewriteWikiLinksForRename(
    sourceNote.content,
    oldTargetText,
    qualifiedTarget,
  );
  return localUpdateNoteContent(sourceNoteId, nextContent);
}

export async function localGetBacklinks(noteId: string): Promise<NoteRecord[]> {
  const [allNotes, allFolders] = await Promise.all([
    localListNotes(),
    localListFolders(),
  ]);
  const folderPathMap = buildLocalFolderPathMap(allFolders);
  const backlinks: NoteRecord[] = [];

  for (const note of allNotes) {
    if (note.id === noteId || note.type === 'canvas') continue;
    const links = extractWikiLinks(note.content);
    const pointsHere = links.some(
      (link) => resolveWikiTargetId(link.target, allNotes, folderPathMap) === noteId,
    );
    if (pointsHere) {
      backlinks.push(note);
    }
  }

  return backlinks.sort((a, b) =>
    a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }),
  );
}

export async function localListTagsAndMappings(): Promise<{
  tags: TagWithCount[];
  noteTagsMap: Map<string, string[]>;
}> {
  const notes = await localListNotes();
  const counts = new Map<string, number>();
  const noteTagsMap = new Map<string, string[]>();

  for (const note of notes) {
    if (note.type === 'canvas') continue;
    const tagNames =
      note.type === 'code'
        ? extractCodeTags(note.content)
        : extractTags(note.content);
    if (tagNames.length === 0) continue;

    noteTagsMap.set(note.id, tagNames);
    for (const tag of tagNames) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }

  const tags: TagWithCount[] = Array.from(counts.entries())
    .map(([name, count]) => ({
      id: `local-tag:${name}`,
      name,
      count,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return { tags, noteTagsMap };
}

export async function localGetOrCreateDailyNote(
  dateStr: string = formatDailyNoteDate(),
): Promise<NoteRecord> {
  const notes = await localListNotes();
  const existing = notes.find(
    (n) => (n.isDaily && n.dailyDate === dateStr) || n.title === dateStr,
  );
  if (existing) return existing;

  const dailyFolderId = await localEnsureFolderHierarchy(['Daily Notes']);
  return localCreateNote({
    folderId: dailyFolderId,
    title: dateStr,
    content: `# ${dateStr}\n\n#daily-note\n\n## Notes\n\n\n## Tasks\n- [ ] \n`,
    type: 'markdown',
    isDaily: true,
    dailyDate: dateStr,
  });
}

export async function localGetAdjacentDailyNotes(dailyDate: string): Promise<{
  prev: NoteRecord | null;
  next: NoteRecord | null;
}> {
  const notes = await localListNotes();
  const sorted = notes
    .filter((n) => (n.isDaily && n.dailyDate) || /^\d{4}-\d{2}-\d{2}$/.test(n.title))
    .map((n) => ({
      note: n,
      date: n.dailyDate ?? n.title,
    }))
    .sort((a, b) => a.date.localeCompare(b.date));

  let prev: NoteRecord | null = null;
  let next: NoteRecord | null = null;
  for (const item of sorted) {
    if (item.date < dailyDate) {
      prev = item.note;
    } else if (item.date > dailyDate && !next) {
      next = item.note;
    }
  }
  return { prev, next };
}

// =========================================================================
// Attachments
// =========================================================================

function mapAttachmentMetaToRecord(
  meta: LocalAttachmentMetaDto,
  data: Blob,
): AttachmentRecord {
  return {
    id: meta.id,
    noteId: meta.noteId,
    fileName: meta.fileName,
    mimeType: meta.mimeType,
    size: meta.size,
    data,
    createdAt: meta.createdAt,
  };
}

export async function localSaveAttachment(
  file: File | Blob,
  noteId: string,
  fileName?: string,
): Promise<AttachmentRecord> {
  const rawName = fileName ?? (file instanceof File ? file.name : 'attachment');
  const resolvedName = sanitizeAttachmentFileName(rawName);
  validateAttachmentFile(file, resolvedName);
  const mimeType = file.type || 'application/octet-stream';
  const base64Data = await blobToBase64(file);
  const meta = await getAdapter().saveAttachment({
    noteId,
    fileName: resolvedName,
    mimeType,
    base64Data,
  });
  return mapAttachmentMetaToRecord(meta, file);
}

export async function localGetAttachment(
  id: string,
): Promise<AttachmentRecord | null> {
  const payload = await getAdapter().getAttachment(id);
  if (!payload) return null;
  const bytes = base64ToUint8Array(payload.base64Data);
  const blob = new Blob([bytes.buffer as ArrayBuffer], {
    type: payload.meta.mimeType,
  });
  return mapAttachmentMetaToRecord(payload.meta, blob);
}

export async function localListAttachmentsForNote(
  noteId: string,
): Promise<AttachmentRecord[]> {
  const metas = await getAdapter().listAttachmentsForNote(noteId);
  const out: AttachmentRecord[] = [];
  for (const meta of metas) {
    const loaded = await localGetAttachment(meta.id);
    if (loaded) out.push(loaded);
  }
  return out;
}

export async function localDeleteAttachment(id: string): Promise<void> {
  await getAdapter().deleteAttachment(id);
}

export async function localDeleteUnusedAttachmentsForNote(
  noteId: string,
  referencedIds: readonly string[],
): Promise<number> {
  const metas = await getAdapter().listAttachmentsForNote(noteId);
  const keep = new Set(referencedIds);
  let removed = 0;
  for (const meta of metas) {
    if (!keep.has(meta.id)) {
      await getAdapter().deleteAttachment(meta.id);
      removed += 1;
    }
  }
  return removed;
}

// =========================================================================
// Structured Entities Helper
// =========================================================================

async function listJsonEntities<T>(table: LocalWorkspaceEntityTable): Promise<T[]> {
  const rawRows = await getAdapter().listEntities(table);
  const parsed: T[] = [];
  for (const row of rawRows) {
    try {
      parsed.push(JSON.parse(row) as T);
    } catch {
      // Skip malformed row gracefully
    }
  }
  return parsed;
}

async function upsertJsonEntity<T extends { id: string }>(
  table: LocalWorkspaceEntityTable,
  record: T,
  updatedAt: string,
  parentId: string | null = null,
): Promise<T> {
  await getAdapter().upsertEntity({
    table,
    id: record.id,
    parentId,
    updatedAt,
    payloadJson: JSON.stringify(record),
  });
  return record;
}

// =========================================================================
// Tasks
// =========================================================================

function dedupeIds(ids: readonly string[] | undefined): string[] {
  if (!ids) return [];
  return Array.from(new Set(ids.filter((id) => id.trim().length > 0)));
}

function normalizeDurationMinutes(value: number | null | undefined): number | undefined {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return undefined;
  }
  const rounded = Math.round(value);
  return rounded > 0 ? rounded : undefined;
}

function normalizeDueTime(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  return /^\d{2}:\d{2}$/.test(trimmed) ? trimmed : undefined;
}

export async function localListTasks(): Promise<TaskRecord[]> {
  const all = await listJsonEntities<TaskRecord>('tasks');
  return all
    .filter((t) => !t.deletedAt)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function localGetTaskById(taskId: string): Promise<TaskRecord | null> {
  const all = await localListTasks();
  return all.find((t) => t.id === taskId) ?? null;
}

export async function localListTasksForNote(noteId: string): Promise<TaskRecord[]> {
  const all = await localListTasks();
  return all.filter((t) => t.linkedNoteIds.includes(noteId));
}

export async function localCreateTask(input: CreateTaskInput): Promise<TaskRecord> {
  const title = input.title.trim();
  if (!title) {
    throw new Error('Task title is required.');
  }
  const startDate = input.startDate?.trim() || undefined;
  const dueDate = input.dueDate?.trim() || undefined;
  const dueTime = normalizeDueTime(input.dueTime);
  const durationMinutes = normalizeDurationMinutes(input.durationMinutes);
  const dateError = validateTaskDates(startDate, dueDate);
  if (dateError) {
    throw new Error(dateError);
  }
  const now = new Date().toISOString();
  const status: TaskStatus = input.status ?? 'todo';
  const description = input.description?.trim() || undefined;
  const category = input.category?.trim() || undefined;
  const group = input.group?.trim() || undefined;

  const task: TaskRecord = {
    id: createUuid(),
    userId: input.userId || 'local',
    title,
    ...(description ? { description } : {}),
    status,
    priority: (input.priority ?? 'medium') as TaskPriority,
    ...(startDate ? { startDate } : {}),
    ...(dueDate ? { dueDate } : {}),
    ...(dueTime ? { dueTime } : {}),
    ...(durationMinutes !== undefined ? { durationMinutes } : {}),
    tags: normalizeTaskTags(input.tags ?? []),
    ...(category ? { category } : {}),
    ...(group ? { group } : {}),
    isBacklog: Boolean(input.isBacklog),
    isStarred: Boolean(input.isStarred),
    linkedNoteIds: dedupeIds(input.linkedNoteIds),
    ...(input.skill_id ? { skill_id: input.skill_id } : {}),
    ...(input.topic_id ? { topic_id: input.topic_id } : {}),
    createdAt: now,
    updatedAt: now,
    ...(status === 'done' ? { completedAt: now } : {}),
    revision: 1,
  };

  return upsertJsonEntity('tasks', task, task.updatedAt);
}

export async function localUpdateTask(
  taskId: string,
  patch: UpdateTaskPatch,
  expected?: TaskRecord,
): Promise<TaskRecord> {
  const existing = await localGetTaskById(taskId);
  if (!existing || existing.deletedAt) {
    throw new Error('Task not found.');
  }
  if (expected) {
    const editedFields = Object.keys(patch) as (keyof UpdateTaskPatch)[];
    for (const field of editedFields) {
      if (JSON.stringify(existing[field]) !== JSON.stringify(expected[field])) {
        throw new Error('This task was edited elsewhere. Your draft is still here.');
      }
    }
  }
  const nextTitle =
    patch.title !== undefined ? patch.title.trim() : existing.title;
  if (!nextTitle) {
    throw new Error('Task title cannot be empty.');
  }

  const nextStartDate =
    patch.startDate === null
      ? undefined
      : patch.startDate !== undefined
        ? patch.startDate.trim() || undefined
        : existing.startDate;
  const nextDueDate =
    patch.dueDate === null
      ? undefined
      : patch.dueDate !== undefined
        ? patch.dueDate.trim() || undefined
        : existing.dueDate;
  const nextDueTime =
    patch.dueTime === null
      ? undefined
      : patch.dueTime !== undefined
        ? normalizeDueTime(patch.dueTime)
        : existing.dueTime;
  const nextDurationMinutes =
    patch.durationMinutes === null
      ? undefined
      : patch.durationMinutes !== undefined
        ? normalizeDurationMinutes(patch.durationMinutes)
        : existing.durationMinutes;

  const dateError = validateTaskDates(nextStartDate, nextDueDate);
  if (dateError) {
    throw new Error(dateError);
  }

  const now = new Date().toISOString();
  const nextStatus = patch.status ?? existing.status;
  const nextCompletedAt =
    nextStatus === 'done'
      ? existing.completedAt ?? now
      : patch.status !== undefined
        ? undefined
        : existing.completedAt;

  const {
    startDate: _sd,
    dueDate: _dd,
    dueTime: _dt,
    durationMinutes: _dm,
    description: _desc,
    category: _cat,
    group: _grp,
    completedAt: _comp,
    skill_id: _sk,
    topic_id: _tp,
    ...rest
  } = existing;

  const nextDescription =
    patch.description !== undefined
      ? patch.description.trim() || undefined
      : existing.description;
  const nextCategory =
    patch.category === null
      ? undefined
      : patch.category !== undefined
        ? patch.category.trim() || undefined
        : existing.category;
  const nextGroup =
    patch.group === null
      ? undefined
      : patch.group !== undefined
        ? patch.group.trim() || undefined
        : existing.group;
  const nextSkillId =
    patch.skill_id === null
      ? undefined
      : patch.skill_id !== undefined
        ? patch.skill_id || undefined
        : existing.skill_id ?? undefined;
  const nextTopicId =
    patch.topic_id === null
      ? undefined
      : patch.topic_id !== undefined
        ? patch.topic_id || undefined
        : existing.topic_id ?? undefined;

  const next: TaskRecord = {
    ...rest,
    title: nextTitle,
    status: nextStatus,
    priority: patch.priority ?? existing.priority,
    tags: patch.tags !== undefined ? normalizeTaskTags(patch.tags) : existing.tags,
    isBacklog: patch.isBacklog !== undefined ? patch.isBacklog : Boolean(existing.isBacklog),
    isStarred: patch.isStarred !== undefined ? patch.isStarred : Boolean(existing.isStarred),
    linkedNoteIds:
      patch.linkedNoteIds !== undefined
        ? dedupeIds(patch.linkedNoteIds)
        : existing.linkedNoteIds,
    ...(nextDescription ? { description: nextDescription } : {}),
    ...(nextStartDate ? { startDate: nextStartDate } : {}),
    ...(nextDueDate ? { dueDate: nextDueDate } : {}),
    ...(nextDueTime ? { dueTime: nextDueTime } : {}),
    ...(nextDurationMinutes !== undefined ? { durationMinutes: nextDurationMinutes } : {}),
    ...(nextCategory ? { category: nextCategory } : {}),
    ...(nextGroup ? { group: nextGroup } : {}),
    ...(nextCompletedAt ? { completedAt: nextCompletedAt } : {}),
    ...(nextSkillId ? { skill_id: nextSkillId } : {}),
    ...(nextTopicId ? { topic_id: nextTopicId } : {}),
    updatedAt: now,
    revision: existing.revision + 1,
  };

  return upsertJsonEntity('tasks', next, next.updatedAt);
}

export async function localToggleTaskCompleted(taskId: string): Promise<TaskRecord> {
  const existing = await localGetTaskById(taskId);
  if (!existing) {
    throw new Error('Task not found.');
  }
  const nextStatus: TaskStatus = existing.status === 'done' ? 'todo' : 'done';
  return localUpdateTask(taskId, { status: nextStatus });
}

export async function localToggleTaskStarred(taskId: string): Promise<TaskRecord> {
  const existing = await localGetTaskById(taskId);
  if (!existing) {
    throw new Error('Task not found.');
  }
  return localUpdateTask(taskId, { isStarred: !existing.isStarred });
}

export async function localDeleteTask(taskId: string): Promise<void> {
  await getAdapter().deleteEntity('tasks', taskId);
}

// =========================================================================
// Calendar Events
// =========================================================================

export async function localListCalendarEvents(): Promise<CalendarEventRecord[]> {
  const all = await listJsonEntities<CalendarEventRecord>('calendar_events');
  return all
    .filter((e) => !e.deletedAt)
    .sort((a, b) => a.startAt.localeCompare(b.startAt));
}

export async function localGetCalendarEventById(
  eventId: string,
): Promise<CalendarEventRecord | null> {
  const all = await localListCalendarEvents();
  return all.find((e) => e.id === eventId) ?? null;
}

export async function localListEventsForNote(
  noteId: string,
): Promise<CalendarEventRecord[]> {
  const all = await localListCalendarEvents();
  return all.filter((ev) => ev.linkedNoteIds.includes(noteId));
}

export async function localListEventsForTask(
  taskId: string,
): Promise<CalendarEventRecord[]> {
  const all = await localListCalendarEvents();
  return all.filter((ev) => ev.linkedTaskIds.includes(taskId));
}

export async function localCreateCalendarEvent(
  input: CreateCalendarEventInput,
): Promise<CalendarEventRecord> {
  const title = input.title.trim();
  if (!title) {
    throw new Error('Event title is required.');
  }
  const rangeErr = validateEventRange(input.startAt, input.endAt);
  if (rangeErr) {
    throw new Error(rangeErr);
  }
  const now = new Date().toISOString();
  const description = input.description?.trim() || undefined;
  const location = input.location?.trim() || undefined;
  const color =
    input.color && input.color !== 'default'
      ? input.color.trim() || DEFAULT_EVENT_COLOR
      : DEFAULT_EVENT_COLOR;
  const timezone = input.timezone?.trim() || getLocalTimezone();
  const rrule = input.rrule?.trim() || undefined;
  const exdates =
    input.exdates && input.exdates.length > 0 ? dedupeIds(input.exdates) : undefined;

  const record: CalendarEventRecord = {
    id: createUuid(),
    userId: input.userId || 'local',
    title,
    ...(description ? { description } : {}),
    ...(location ? { location } : {}),
    startAt: input.startAt,
    endAt: input.endAt,
    allDay: Boolean(input.allDay),
    timezone,
    category: input.category ?? 'personal',
    ...(color ? { color } : {}),
    linkedNoteIds: dedupeIds(input.linkedNoteIds),
    linkedTaskIds: dedupeIds(input.linkedTaskIds),
    ...(rrule ? { rrule } : {}),
    ...(exdates ? { exdates } : {}),
    createdAt: now,
    updatedAt: now,
    revision: 1,
  };

  return upsertJsonEntity('calendar_events', record, record.updatedAt);
}

export async function localUpdateCalendarEvent(
  eventId: string,
  patch: UpdateCalendarEventPatch,
): Promise<CalendarEventRecord> {
  const existing = await localGetCalendarEventById(eventId);
  if (!existing) {
    throw new Error('Calendar event not found.');
  }
  const nextTitle =
    patch.title !== undefined ? patch.title.trim() : existing.title;
  if (!nextTitle) {
    throw new Error('Event title cannot be empty.');
  }
  const nextStartAt = patch.startAt ?? existing.startAt;
  const nextEndAt = patch.endAt ?? existing.endAt;
  const rangeErr = validateEventRange(nextStartAt, nextEndAt);
  if (rangeErr) {
    throw new Error(rangeErr);
  }

  const nextDescription =
    patch.description === null
      ? undefined
      : patch.description !== undefined
        ? patch.description.trim() || undefined
        : existing.description;
  const nextLocation =
    patch.location === null
      ? undefined
      : patch.location !== undefined
        ? patch.location.trim() || undefined
        : existing.location;
  const nextColor =
    patch.color === null
      ? DEFAULT_EVENT_COLOR
      : patch.color !== undefined
        ? patch.color.trim() || DEFAULT_EVENT_COLOR
        : existing.color ?? DEFAULT_EVENT_COLOR;
  const nextRrule =
    patch.rrule === null
      ? undefined
      : patch.rrule !== undefined
        ? patch.rrule.trim() || undefined
        : existing.rrule;
  const nextExdates =
    patch.exdates === null
      ? undefined
      : patch.exdates !== undefined
        ? dedupeIds(patch.exdates)
        : existing.exdates;

  const {
    description: _desc,
    location: _loc,
    color: _col,
    rrule: _rr,
    exdates: _ex,
    ...rest
  } = existing;

  const next: CalendarEventRecord = {
    ...rest,
    title: nextTitle,
    startAt: nextStartAt,
    endAt: nextEndAt,
    allDay: patch.allDay ?? existing.allDay,
    timezone:
      patch.timezone !== undefined
        ? patch.timezone.trim() || existing.timezone
        : existing.timezone,
    category: patch.category ?? existing.category,
    linkedNoteIds:
      patch.linkedNoteIds !== undefined
        ? dedupeIds(patch.linkedNoteIds)
        : existing.linkedNoteIds,
    linkedTaskIds:
      patch.linkedTaskIds !== undefined
        ? dedupeIds(patch.linkedTaskIds)
        : existing.linkedTaskIds,
    ...(nextDescription ? { description: nextDescription } : {}),
    ...(nextLocation ? { location: nextLocation } : {}),
    ...(nextColor ? { color: nextColor } : {}),
    ...(nextRrule ? { rrule: nextRrule } : {}),
    ...(nextExdates && nextExdates.length > 0 ? { exdates: nextExdates } : {}),
    updatedAt: new Date().toISOString(),
    revision: existing.revision + 1,
  };

  return upsertJsonEntity('calendar_events', next, next.updatedAt);
}

export async function localDeleteCalendarEvent(eventId: string): Promise<void> {
  await getAdapter().deleteEntity('calendar_events', eventId);
}

// =========================================================================
// Habits & Habit Logs
// =========================================================================

function resolveHabitTargetDays(
  frequency: HabitFrequency,
  customDays?: readonly number[],
): number[] {
  if (frequency === 'daily') return [0, 1, 2, 3, 4, 5, 6];
  if (frequency === 'weekdays') return [1, 2, 3, 4, 5];
  const cleaned = Array.from(
    new Set((customDays ?? []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)),
  ).sort((a, b) => a - b);
  return cleaned.length > 0 ? cleaned : [1, 3, 5];
}

function normalizeHabitCategory(raw: unknown): HabitCategory {
  if (typeof raw !== 'string') return 'Personal';
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed.slice(0, 40) : 'Personal';
}

export async function localListHabits(): Promise<HabitRecord[]> {
  const all = await listJsonEntities<HabitRecord>('habits');
  return all.sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

export async function localListHabitLogs(): Promise<HabitLogRecord[]> {
  return listJsonEntities<HabitLogRecord>('habit_logs');
}

export async function localCreateHabit(
  input: CreateHabitInput,
): Promise<HabitRecord> {
  const title = input.title.trim();
  if (!title) {
    throw new Error('Habit title is required.');
  }
  const existing = await localListHabits();
  const maxOrder = existing.reduce((max, h) => Math.max(max, h.sortOrder), -1);
  const frequency: HabitFrequency = input.frequency ?? 'daily';
  const now = new Date().toISOString();
  const description = input.description?.trim() || undefined;

  const habit: HabitRecord = {
    id: createUuid(),
    userId: input.userId || 'local',
    title,
    ...(description ? { description } : {}),
    category: normalizeHabitCategory(input.category),
    frequency,
    targetDays: resolveHabitTargetDays(frequency, input.targetDays),
    accentColor: (input.accentColor ?? 'sage') as HabitAccentColor,
    sortOrder: input.sortOrder ?? maxOrder + 1,
    isArchived: false,
    createdAt: now,
    updatedAt: now,
  };

  return upsertJsonEntity('habits', habit, habit.updatedAt);
}

export async function localUpdateHabit(
  habitId: string,
  patch: UpdateHabitPatch,
): Promise<HabitRecord> {
  const existingList = await localListHabits();
  const existing = existingList.find((h) => h.id === habitId);
  if (!existing) {
    throw new Error('Habit not found.');
  }
  const nextTitle =
    patch.title !== undefined ? patch.title.trim() : existing.title;
  if (!nextTitle) {
    throw new Error('Habit title cannot be empty.');
  }
  const nextFrequency = patch.frequency ?? existing.frequency;
  const nextTargetDays =
    patch.frequency !== undefined || patch.targetDays !== undefined
      ? resolveHabitTargetDays(nextFrequency, patch.targetDays ?? existing.targetDays)
      : [...existing.targetDays];
  const nextDescription =
    patch.description === null
      ? undefined
      : patch.description !== undefined
        ? patch.description.trim() || undefined
        : existing.description;

  const { description: _desc, ...rest } = existing;
  const updated: HabitRecord = {
    ...rest,
    title: nextTitle,
    ...(nextDescription ? { description: nextDescription } : {}),
    category:
      patch.category !== undefined
        ? normalizeHabitCategory(patch.category)
        : existing.category,
    frequency: nextFrequency,
    targetDays: nextTargetDays,
    accentColor: patch.accentColor ?? existing.accentColor,
    sortOrder: patch.sortOrder ?? existing.sortOrder,
    isArchived: patch.isArchived ?? existing.isArchived,
    updatedAt: new Date().toISOString(),
  };

  return upsertJsonEntity('habits', updated, updated.updatedAt);
}

export async function localDeleteHabit(habitId: string): Promise<void> {
  const logs = await localListHabitLogs();
  for (const log of logs) {
    if (log.habitId === habitId) {
      await getAdapter().deleteEntity('habit_logs', log.id);
    }
  }
  await getAdapter().deleteEntity('habits', habitId);
}

export async function localToggleHabitLog(
  habitId: string,
  completedDate: string,
  userId = 'local',
): Promise<{ completed: boolean; log: HabitLogRecord | null }> {
  const logs = await localListHabitLogs();
  const existing = logs.find(
    (l) => l.habitId === habitId && l.completedDate === completedDate,
  );
  if (existing) {
    await getAdapter().deleteEntity('habit_logs', existing.id);
    return { completed: false, log: null };
  }

  const now = new Date().toISOString();
  const created: HabitLogRecord = {
    id: habitLogEntityId(habitId, completedDate),
    habitId,
    userId,
    completedDate,
    createdAt: now,
  };
  await upsertJsonEntity('habit_logs', created, now, habitId);
  return { completed: true, log: created };
}

// =========================================================================
// Focus Sessions
// =========================================================================

export async function localListFocusSessions(): Promise<FocusSessionRecord[]> {
  const all = await listJsonEntities<FocusSessionRecord>('focus_sessions');
  return all.sort((a, b) => b.completedAt.localeCompare(a.completedAt));
}

export async function localCreateFocusSession(
  input: CreateFocusSessionInput,
): Promise<FocusSessionRecord> {
  const durationMinutes = Math.max(1, Math.round(input.durationMinutes));
  const completedAt = input.completedAt ?? new Date().toISOString();
  const record: FocusSessionRecord = {
    id: input.id || createUuid(),
    userId: input.userId || 'local',
    taskId: input.taskId ?? null,
    taskTitle: input.taskTitle?.trim() || null,
    durationMinutes,
    completedAt,
  };
  return upsertJsonEntity('focus_sessions', record, record.completedAt);
}

export async function localDeleteFocusSession(sessionId: string): Promise<void> {
  await getAdapter().deleteEntity('focus_sessions', sessionId);
}

// =========================================================================
// Skills & Skill Topics
// =========================================================================

function normalizeProgressNote(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeTargetHours(
  value: number | null | undefined,
): number | undefined {
  if (value === null || value === undefined || !Number.isFinite(value) || value < 0) {
    return undefined;
  }
  return Math.round(value * 100) / 100;
}

export async function localListSkills(): Promise<SkillRecord[]> {
  const all = await listJsonEntities<SkillRecord>('skills');
  return all
    .filter((s) => !s.deleted_at)
    .sort(
      (a, b) =>
        a.order_index - b.order_index || a.created_at.localeCompare(b.created_at),
    );
}

export async function localListSkillTopics(
  skillId?: string,
): Promise<SkillTopicRecord[]> {
  const all = await listJsonEntities<SkillTopicRecord>('skill_topics');
  return all
    .filter((t) => !t.deleted_at && (!skillId || t.skill_id === skillId))
    .sort(
      (a, b) =>
        a.order_index - b.order_index || a.created_at.localeCompare(b.created_at),
    );
}

export async function localCreateSkill(
  input: CreateSkillInput,
): Promise<SkillRecord> {
  const name = input.name.trim();
  if (!name) {
    throw new Error('Skill name is required.');
  }
  const existing = await localListSkills();
  const nextOrderIndex =
    input.order_index ??
    (existing.length === 0
      ? 0
      : Math.max(...existing.map((s) => s.order_index)) + 1);
  const now = new Date().toISOString();
  const description = input.description?.trim() || undefined;
  const targetHours = normalizeTargetHours(input.target_hours);

  const skill: SkillRecord = {
    id: createUuid(),
    name,
    ...(description ? { description } : {}),
    icon: input.icon?.trim() || 'book-open',
    color: input.color?.trim() || 'sage',
    ...(targetHours !== undefined ? { target_hours: targetHours } : {}),
    ...(input.mindmap_data ? { mindmap_data: input.mindmap_data } : {}),
    order_index: nextOrderIndex,
    created_at: now,
    updated_at: now,
    deleted_at: null,
  };

  return upsertJsonEntity('skills', skill, skill.updated_at);
}

export async function localUpdateSkill(
  skillId: string,
  patch: UpdateSkillPatch,
): Promise<SkillRecord> {
  const existingList = await localListSkills();
  const existing = existingList.find((s) => s.id === skillId);
  if (!existing) {
    throw new Error('Skill not found.');
  }
  const nextName =
    patch.name !== undefined ? patch.name.trim() || existing.name : existing.name;
  const nextDescription =
    patch.description === null
      ? undefined
      : patch.description !== undefined
        ? patch.description.trim() || undefined
        : existing.description;
  const nextTargetHours =
    patch.target_hours === null
      ? undefined
      : patch.target_hours !== undefined
        ? normalizeTargetHours(patch.target_hours)
        : existing.target_hours;
  const nextMindmapData =
    patch.mindmap_data === null
      ? undefined
      : patch.mindmap_data !== undefined
        ? patch.mindmap_data
        : existing.mindmap_data;

  const next: SkillRecord = {
    id: existing.id,
    name: nextName,
    ...(nextDescription ? { description: nextDescription } : {}),
    icon: patch.icon !== undefined ? patch.icon.trim() || existing.icon : existing.icon,
    color: patch.color !== undefined ? patch.color.trim() || existing.color : existing.color,
    ...(nextTargetHours !== undefined ? { target_hours: nextTargetHours } : {}),
    ...(nextMindmapData ? { mindmap_data: nextMindmapData } : {}),
    order_index:
      patch.order_index !== undefined ? patch.order_index : existing.order_index,
    created_at: existing.created_at,
    updated_at: new Date().toISOString(),
    deleted_at: null,
  };

  return upsertJsonEntity('skills', next, next.updated_at);
}

export async function localUpdateSkillMindmap(
  skillId: string,
  mindmapData: Record<string, unknown> | null,
): Promise<SkillRecord> {
  return localUpdateSkill(skillId, { mindmap_data: mindmapData });
}

export async function localDeleteSkill(skillId: string): Promise<void> {
  const topics = await localListSkillTopics(skillId);
  for (const topic of topics) {
    await getAdapter().deleteEntity('skill_topics', topic.id);
  }
  await getAdapter().deleteEntity('skills', skillId);
}

export async function localAddTopic(
  input: CreateSkillTopicInput,
): Promise<SkillTopicRecord> {
  const title = input.title.trim();
  if (!title) {
    throw new Error('Topic title is required.');
  }
  const siblings = await localListSkillTopics(input.skill_id);
  const nextOrderIndex =
    input.order_index ??
    (siblings.length === 0
      ? 0
      : Math.max(...siblings.map((t) => t.order_index)) + 1);
  const now = new Date().toISOString();
  const isCompleted = Boolean(input.is_completed);

  const topic: SkillTopicRecord = {
    id: createUuid(),
    skill_id: input.skill_id,
    section_name: input.section_name?.trim() || 'General',
    title,
    progress_note: normalizeProgressNote(input.progress_note),
    is_completed: isCompleted,
    completed_at: isCompleted ? now : null,
    order_index: nextOrderIndex,
    created_at: now,
    updated_at: now,
    deleted_at: null,
  };

  return upsertJsonEntity('skill_topics', topic, topic.updated_at, topic.skill_id);
}

export async function localUpdateTopic(
  topicId: string,
  patch: UpdateSkillTopicPatch,
): Promise<SkillTopicRecord> {
  const all = await localListSkillTopics();
  const existing = all.find((t) => t.id === topicId);
  if (!existing) {
    throw new Error('Topic not found.');
  }
  const now = new Date().toISOString();
  const nextCompleted =
    patch.is_completed !== undefined ? patch.is_completed : existing.is_completed;
  const nextCompletedAt = nextCompleted
    ? existing.is_completed
      ? existing.completed_at ?? now
      : now
    : null;

  const next: SkillTopicRecord = {
    id: existing.id,
    skill_id: existing.skill_id,
    section_name:
      patch.section_name !== undefined
        ? patch.section_name.trim() || 'General'
        : existing.section_name,
    title:
      patch.title !== undefined ? patch.title.trim() || existing.title : existing.title,
    progress_note:
      patch.progress_note !== undefined
        ? normalizeProgressNote(patch.progress_note)
        : existing.progress_note ?? null,
    is_completed: nextCompleted,
    completed_at: nextCompletedAt,
    order_index:
      patch.order_index !== undefined ? patch.order_index : existing.order_index,
    created_at: existing.created_at,
    updated_at: now,
    deleted_at: null,
  };

  return upsertJsonEntity('skill_topics', next, next.updated_at, next.skill_id);
}

export async function localUpdateTopicNote(
  topicId: string,
  note: string | null,
): Promise<SkillTopicRecord> {
  return localUpdateTopic(topicId, { progress_note: note });
}

export async function localToggleTopic(
  topicId: string,
): Promise<SkillTopicRecord> {
  const all = await localListSkillTopics();
  const existing = all.find((t) => t.id === topicId);
  if (!existing) {
    throw new Error('Topic not found.');
  }
  return localUpdateTopic(topicId, { is_completed: !existing.is_completed });
}

export async function localDeleteTopic(topicId: string): Promise<void> {
  await getAdapter().deleteEntity('skill_topics', topicId);
}

export async function localReorderTopics(
  skillId: string,
  orderedTopicIds: readonly string[],
): Promise<SkillTopicRecord[]> {
  const all = await localListSkillTopics(skillId);
  const byId = new Map(all.map((t) => [t.id, t]));
  const seen = new Set<string>();
  const ordered: SkillTopicRecord[] = [];
  for (const id of orderedTopicIds) {
    const topic = byId.get(id);
    if (topic && !seen.has(id)) {
      seen.add(id);
      ordered.push(topic);
    }
  }
  for (const topic of all) {
    if (!seen.has(topic.id)) ordered.push(topic);
  }
  const now = new Date().toISOString();
  const result: SkillTopicRecord[] = [];
  for (let idx = 0; idx < ordered.length; idx += 1) {
    const topic = ordered[idx];
    if (!topic) continue;
    if (topic.order_index !== idx) {
      const next: SkillTopicRecord = { ...topic, order_index: idx, updated_at: now };
      await upsertJsonEntity('skill_topics', next, now, next.skill_id);
      result.push(next);
    } else {
      result.push(topic);
    }
  }
  return result;
}

export async function localRenameTopicSection(
  skillId: string,
  oldSectionName: string,
  newSectionName: string,
): Promise<SkillTopicRecord[]> {
  const nextSection = newSectionName.trim();
  const siblings = await localListSkillTopics(skillId);
  if (!nextSection || nextSection === oldSectionName) {
    return siblings;
  }
  const now = new Date().toISOString();
  const results: SkillTopicRecord[] = [];
  for (const topic of siblings) {
    if ((topic.section_name.trim() || 'General') === oldSectionName) {
      const next: SkillTopicRecord = {
        ...topic,
        section_name: nextSection,
        updated_at: now,
      };
      await upsertJsonEntity('skill_topics', next, now, next.skill_id);
      results.push(next);
    } else {
      results.push(topic);
    }
  }
  return results;
}

export async function localDeleteTopicSection(
  skillId: string,
  sectionName: string,
  mode: 'move_to_general' | 'delete_all',
): Promise<void> {
  const siblings = await localListSkillTopics(skillId);
  const now = new Date().toISOString();
  for (const topic of siblings) {
    const normalized = topic.section_name.trim() || 'General';
    if (normalized !== sectionName) continue;
    if (mode === 'move_to_general') {
      if (normalized === 'General') continue;
      const moved: SkillTopicRecord = {
        ...topic,
        section_name: 'General',
        updated_at: now,
      };
      await upsertJsonEntity('skill_topics', moved, now, moved.skill_id);
    } else {
      await getAdapter().deleteEntity('skill_topics', topic.id);
    }
  }
}
