import { isCanvasNote } from '@/features/notes/utils/canvasNote';
import {
  getCodeLanguageMeta,
  getNoteLanguage,
  isCodeNote,
} from '@/features/notes/utils/codeNote';
import { isTextNote } from '@/features/notes/utils/textNote';
import type { FolderRecord, NoteRecord } from '@/services/storage/db';

export type FolderExplorerViewMode = 'grid' | 'list';
export type FolderExplorerSortBy = 'name' | 'modified';
export type FolderExplorerSortDir = 'asc' | 'desc';

export interface FolderItemCounts {
  readonly folderCount: number;
  readonly noteCount: number;
  readonly totalCount: number;
}

export interface NoteFileTypeInfo {
  readonly kind: 'markdown' | 'text' | 'code' | 'canvas';
  readonly label: string;
  readonly badge: string;
}

/**
 * Returns the root-to-current folder breadcrumb chain, guarding against cycles
 * and ignoring deleted folders.
 */
export function buildFolderBreadcrumb(
  folders: readonly FolderRecord[],
  currentFolderId: string | null,
): FolderRecord[] {
  if (!currentFolderId) return [];
  const byId = new Map<string, FolderRecord>();
  for (const folder of folders) {
    if (!folder.deletedAt) {
      byId.set(folder.id, folder);
    }
  }

  const chain: FolderRecord[] = [];
  const seen = new Set<string>();
  let cursor = byId.get(currentFolderId);
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    chain.push(cursor);
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
  }
  return chain.reverse();
}

/**
 * Returns only non-deleted folders whose direct parent matches `currentFolderId`
 * (or root-level folders when `currentFolderId` is `null`).
 */
export function getDirectChildFolders(
  folders: readonly FolderRecord[],
  currentFolderId: string | null,
): FolderRecord[] {
  const targetParent = currentFolderId ?? null;
  return folders.filter(
    (folder) => !folder.deletedAt && (folder.parentId ?? null) === targetParent,
  );
}

/**
 * Returns only non-deleted notes whose direct folder matches `currentFolderId`
 * (or root/uncategorized notes when `currentFolderId` is `null`).
 */
export function getDirectChildNotes(
  notes: readonly NoteRecord[],
  currentFolderId: string | null,
): NoteRecord[] {
  const targetFolder = currentFolderId ?? null;
  return notes.filter(
    (note) => !note.deletedAt && (note.folderId ?? null) === targetFolder,
  );
}

/**
 * Computes direct child folder and note counts for every active folder.
 */
export function computeDirectFolderItemCounts(
  folders: readonly FolderRecord[],
  notes: readonly NoteRecord[],
): Map<string, FolderItemCounts> {
  const folderCounts = new Map<string, number>();
  const noteCounts = new Map<string, number>();

  for (const folder of folders) {
    if (folder.deletedAt || !folder.parentId) continue;
    folderCounts.set(folder.parentId, (folderCounts.get(folder.parentId) ?? 0) + 1);
  }

  for (const note of notes) {
    if (note.deletedAt || !note.folderId) continue;
    noteCounts.set(note.folderId, (noteCounts.get(note.folderId) ?? 0) + 1);
  }

  const result = new Map<string, FolderItemCounts>();
  for (const folder of folders) {
    if (folder.deletedAt) continue;
    const fCount = folderCounts.get(folder.id) ?? 0;
    const nCount = noteCounts.get(folder.id) ?? 0;
    result.set(folder.id, {
      folderCount: fCount,
      noteCount: nCount,
      totalCount: fCount + nCount,
    });
  }
  return result;
}

/**
 * Filters folders within the current directory by name and sorts them by
 * name or last modified timestamp.
 */
export function filterAndSortExplorerFolders(
  folders: readonly FolderRecord[],
  query: string,
  sortBy: FolderExplorerSortBy,
  sortDir: FolderExplorerSortDir,
): FolderRecord[] {
  const trimmed = query.trim().toLowerCase();
  const filtered = trimmed
    ? folders.filter((folder) => folder.name.toLowerCase().includes(trimmed))
    : [...folders];

  const dirMultiplier = sortDir === 'asc' ? 1 : -1;
  return filtered.sort((a, b) => {
    if (sortBy === 'modified') {
      const timeCmp = a.updatedAt.localeCompare(b.updatedAt);
      if (timeCmp !== 0) return timeCmp * dirMultiplier;
    }
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) * dirMultiplier;
  });
}

/**
 * Filters notes within the current directory by title or content and sorts
 * them by title or last modified timestamp.
 */
export function filterAndSortExplorerNotes(
  notes: readonly NoteRecord[],
  query: string,
  sortBy: FolderExplorerSortBy,
  sortDir: FolderExplorerSortDir,
): NoteRecord[] {
  const trimmed = query.trim().toLowerCase();
  const filtered = trimmed
    ? notes.filter(
        (note) =>
          note.title.toLowerCase().includes(trimmed) ||
          note.content.toLowerCase().includes(trimmed),
      )
    : [...notes];

  const dirMultiplier = sortDir === 'asc' ? 1 : -1;
  return filtered.sort((a, b) => {
    if (sortBy === 'modified') {
      const timeCmp = a.updatedAt.localeCompare(b.updatedAt);
      if (timeCmp !== 0) return timeCmp * dirMultiplier;
    }
    return a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) * dirMultiplier;
  });
}

/**
 * Classifies a note record for display in the visual folder explorer.
 */
export function getNoteFileTypeInfo(note: NoteRecord): NoteFileTypeInfo {
  if (isCanvasNote(note)) {
    return { kind: 'canvas', label: 'Canvas', badge: 'CANVAS' };
  }
  if (isCodeNote(note)) {
    const meta = getCodeLanguageMeta(getNoteLanguage(note));
    return { kind: 'code', label: meta.label, badge: meta.badge };
  }
  if (isTextNote(note)) {
    return { kind: 'text', label: 'Plain text', badge: 'TXT' };
  }
  return { kind: 'markdown', label: 'Markdown', badge: 'MD' };
}

/**
 * Formats a compact, human-readable item count label for a folder card or row.
 */
export function formatExplorerItemCount(counts: FolderItemCounts | undefined): string {
  if (!counts || counts.totalCount === 0) return 'Empty';
  const parts: string[] = [];
  if (counts.folderCount > 0) {
    parts.push(`${counts.folderCount} ${counts.folderCount === 1 ? 'folder' : 'folders'}`);
  }
  if (counts.noteCount > 0) {
    parts.push(`${counts.noteCount} ${counts.noteCount === 1 ? 'note' : 'notes'}`);
  }
  return parts.join(' · ');
}
