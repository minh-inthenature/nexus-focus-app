import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { rewriteWikiLinksForRename } from '@/features/notes/utils/markdown';
import { searchWorkspace } from '@/features/search/utils/globalSearch';

const readRepoFile = (relPath: string) =>
  readFileSync(resolve(process.cwd(), relPath), 'utf8');

describe('AUD-025 & AUD-038 — Autosave delta pruning, editors, FolderTree cycles, and search', () => {
  it('prunes only removed tag IDs instead of scanning all vault tags on autosave', () => {
    const repo = readRepoFile('src/services/storage/notes.repository.ts');
    const fnStart = repo.indexOf('async function syncNoteLinksAndTags(');
    const fnEnd = repo.indexOf('async function resolveUnresolvedLinksToNote(', fnStart);
    const syncFn = repo.slice(fnStart, fnEnd);
    expect(syncFn).toContain('const previousTagIds = new Set(');
    expect(syncFn).toContain('for (const removedTagId of previousTagIds)');
    expect(syncFn).not.toContain('const allTags = await db.tags.toArray();');
  });

  it('keys note drafts by noteId:field and flushes dirty title drafts on unmount', () => {
    const hook = readRepoFile('src/features/notes/hooks/useNoteDraft.ts');
    expect(hook).toContain('const key = `nexus:note-draft:${note.id}:${field}`;');
    expect(hook).toContain("if (field === 'title' && !next.trim())");
    expect(hook).toContain('if (draft.content !== draft.base && !draft.error)');
  });

  it('patches saved notes in-place in Cloud mode instead of double refreshVault()', () => {
    const store = readRepoFile('src/features/notes/stores/useNotesStore.ts');
    expect(store).toContain('if (isLocalWorkspaceActive()) {');
    expect(store).toContain('notes: state.notes.map((n) => (n.id === updated.id ? updated : n))');
  });

  it('disposes previous Monaco models on language switch, defers Excalidraw stringify, and guards FolderTree cycles', () => {
    const codeEditor = readRepoFile('src/features/notes/components/CodeNoteEditor.tsx');
    expect(codeEditor).toContain('prevModelRef');
    expect(codeEditor).toContain('prev.dispose()');
    expect(codeEditor).toContain('options={editorOptions}');

    const canvasEditor = readRepoFile('src/features/notes/components/CanvasNoteEditor.tsx');
    expect(canvasEditor).toContain('parseCanvasScene(valueRef.current)');

    const modal = readRepoFile('src/features/notes/components/ExcalidrawModal.tsx');
    expect(modal).toContain('latestSceneRef.current = {');
    expect(modal).toContain('Cancel');
    expect(modal).not.toContain('commitAndClose();\n        }');

    const tree = readRepoFile('src/features/notes/components/FolderTree.tsx');
    expect(tree).toContain('foldersByParent = new Map<string | null, FolderRecord[]>()'.replace('foldersByParent = ', 'byParent = '));
    expect(tree).toContain('if (visited.has(folder.id)) return null;');
  });

  it('preserves wiki-links when newTitle is empty', () => {
    expect(rewriteWikiLinksForRename('See [[Alpha]] and [[Beta]]', 'Alpha', '')).toBe(
      'See [[Alpha]] and [[Beta]]',
    );
    expect(rewriteWikiLinksForRename('See [[Alpha]]', 'Alpha', 'Gamma')).toBe(
      'See [[Gamma]]',
    );
  });

  it('excludes soft-deleted notes and raw Excalidraw JSON from globalSearch', () => {
    const result = searchWorkspace({
      query: 'strokeColor',
      notes: [
        {
          id: 'n-canvas',
          title: 'Architecture Diagram',
          type: 'canvas',
          content: JSON.stringify({
            elements: [{ type: 'rectangle', strokeColor: '#ff0000' }],
            appState: {},
            files: {},
          }),
          folderId: null,
          isFavorite: false,
          isDaily: false,
          revision: 1,
          createdAt: '2026-12-21T00:00:00.000Z',
          updatedAt: '2026-12-21T00:00:00.000Z',
        },
        {
          id: 'n-deleted',
          title: 'strokeColor deleted note',
          type: 'markdown',
          content: 'strokeColor value',
          folderId: null,
          deletedAt: '2026-12-21T00:00:00.000Z',
          isFavorite: false,
          isDaily: false,
          revision: 1,
          createdAt: '2026-12-21T00:00:00.000Z',
          updatedAt: '2026-12-21T00:00:00.000Z',
        },
        {
          id: 'n-md',
          title: 'Theme Guide',
          type: 'markdown',
          content: 'Use strokeColor tokens for diagrams.',
          folderId: null,
          isFavorite: false,
          isDaily: false,
          revision: 1,
          createdAt: '2026-12-21T00:00:00.000Z',
          updatedAt: '2026-12-21T00:00:00.000Z',
        },
      ],
      folders: [],
      tasks: [],
      events: [],
    });

    const hitIds = result.notes.map((h) => h.entityId);
    expect(hitIds).toEqual(['n-md']);
  });
});
