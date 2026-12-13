import { describe, expect, it } from 'vitest';
import {
  resolveTargetFolderId,
  type TargetFolderResolutionState,
} from '@/features/notes/stores/useNotesStore';
import { searchWorkspace } from '@/features/search/utils/globalSearch';
import type { FolderRecord, NoteRecord } from '@/services/storage/db';

function makeFolder(
  id: string,
  name: string,
  parentId: string | null = null,
  deletedAt?: string,
): FolderRecord {
  return {
    id,
    name,
    parentId,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...(deletedAt ? { deletedAt } : {}),
  };
}

function makeNote(
  id: string,
  title: string,
  folderId: string | null = null,
): NoteRecord {
  return {
    id,
    folderId,
    title,
    content: '',
    isFavorite: false,
    isDaily: false,
    revision: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
}

describe('Global Command Palette folder search', () => {
  it('indexes active folders with full parent breadcrumb paths and excludes deleted folders', () => {
    const folders: FolderRecord[] = [
      makeFolder('f-phys', 'Physics 2', null),
      makeFolder('f-gauss', "22.Gauss's Law", 'f-phys'),
      makeFolder('f-del', 'Gauss Archived', 'f-phys', '2026-12-10T00:00:00.000Z'),
    ];

    const res = searchWorkspace({
      query: 'gauss',
      notes: [],
      folders,
      tasks: [],
      events: [],
    });

    expect(res.folders).toHaveLength(1);
    expect(res.folders[0]).toMatchObject({
      type: 'folder',
      entityId: 'f-gauss',
      title: "22.Gauss's Law",
      context: "Physics 2 / 22.Gauss's Law",
      to: '/notes',
    });
    expect(res.totalCount).toBe(1);
  });

  it('labels top-level folders as Vault folder and supports matching by parent path', () => {
    const folders: FolderRecord[] = [
      makeFolder('f-phys', 'Physics 2', null),
      makeFolder('f-gauss', "22.Gauss's Law", 'f-phys'),
    ];

    const res = searchWorkspace({
      query: 'physics 2',
      notes: [],
      folders,
      tasks: [],
      events: [],
    });

    expect(res.folders.map((f) => f.entityId)).toEqual(['f-phys', 'f-gauss']);
    expect(res.folders[0]?.context).toBe('Vault folder');
    expect(res.folders[1]?.context).toBe("Physics 2 / 22.Gauss's Law");
  });
});

describe('resolveTargetFolderId priority order', () => {
  const folders: FolderRecord[] = [
    makeFolder('f-isolated', 'Isolated Folder'),
    makeFolder('f-filter', 'Filtered Folder'),
    makeFolder('f-left', 'Left Note Folder'),
    makeFolder('f-right', 'Right Note Folder'),
  ];
  const notes: NoteRecord[] = [
    makeNote('n-left', 'Left Note', 'f-left'),
    makeNote('n-right', 'Right Note', 'f-right'),
  ];

  const baseState: TargetFolderResolutionState = {
    isolatedFolderId: null,
    selectedFolderFilterId: null,
    activeNoteId: 'n-left',
    secondaryNoteId: 'n-right',
    splitViewOpen: false,
    activePane: 'left',
    notes,
    folders,
  };

  it('prioritizes isolatedFolderId > selectedFolderFilterId > activeNote.folderId > null', () => {
    expect(
      resolveTargetFolderId({
        ...baseState,
        isolatedFolderId: 'f-isolated',
        selectedFolderFilterId: 'f-filter',
      }),
    ).toBe('f-isolated');

    expect(
      resolveTargetFolderId({
        ...baseState,
        isolatedFolderId: null,
        selectedFolderFilterId: 'f-filter',
      }),
    ).toBe('f-filter');

    expect(resolveTargetFolderId(baseState)).toBe('f-left');

    expect(
      resolveTargetFolderId({
        ...baseState,
        splitViewOpen: true,
        activePane: 'right',
      }),
    ).toBe('f-right');

    expect(
      resolveTargetFolderId({
        ...baseState,
        activeNoteId: null,
      }),
    ).toBeNull();
  });

  it('ignores stale folder IDs that no longer exist in folders', () => {
    expect(
      resolveTargetFolderId({
        ...baseState,
        isolatedFolderId: 'missing-folder',
        selectedFolderFilterId: 'f-filter',
      }),
    ).toBe('f-filter');
  });
});
