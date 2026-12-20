import { describe, expect, it } from 'vitest';
import {
  buildFolderBreadcrumb,
  computeDirectFolderItemCounts,
  filterAndSortExplorerFolders,
  filterAndSortExplorerNotes,
  formatExplorerItemCount,
  getDirectChildFolders,
  getDirectChildNotes,
  getNoteFileTypeInfo,
} from '@/features/notes/utils/folderExplorer';
import {
  resolveTargetFolderId,
  type TargetFolderResolutionState,
} from '@/features/notes/stores/useNotesStore';
import type { FolderRecord, NoteRecord } from '@/services/storage/db';

function makeFolder(
  id: string,
  name: string,
  parentId: string | null = null,
  overrides: Partial<FolderRecord> = {},
): FolderRecord {
  return {
    id,
    name,
    parentId,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeNote(
  id: string,
  title: string,
  folderId: string | null = null,
  overrides: Partial<NoteRecord> = {},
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
    ...overrides,
  };
}

describe('buildFolderBreadcrumb', () => {
  it('returns empty array for root', () => {
    const folders = [makeFolder('f1', 'Deep Learning')];
    expect(buildFolderBreadcrumb(folders, null)).toEqual([]);
  });

  it('builds root-to-current chain for deeply nested folders', () => {
    const folders = [
      makeFolder('f1', 'Deep Learning'),
      makeFolder('f2', 'Transformers', 'f1'),
      makeFolder('f3', 'Attention', 'f2'),
      makeFolder('f4', 'Unrelated'),
    ];
    expect(buildFolderBreadcrumb(folders, 'f3').map((f) => f.name)).toEqual([
      'Deep Learning',
      'Transformers',
      'Attention',
    ]);
  });

  it('handles cycles and deleted folders safely', () => {
    const cyclic = [
      makeFolder('a', 'A', 'b'),
      makeFolder('b', 'B', 'a'),
    ];
    expect(buildFolderBreadcrumb(cyclic, 'a').map((f) => f.id)).toEqual(['b', 'a']);

    const withDeleted = [
      makeFolder('p', 'Parent', null, { deletedAt: '2026-12-02T00:00:00.000Z' }),
      makeFolder('c', 'Child', 'p'),
    ];
    expect(buildFolderBreadcrumb(withDeleted, 'c').map((f) => f.id)).toEqual(['c']);
  });
});

describe('direct child filtering and counts', () => {
  const folders = [
    makeFolder('root-a', 'Alpha'),
    makeFolder('root-b', 'Beta'),
    makeFolder('child-a1', 'Sub A1', 'root-a'),
    makeFolder('grandchild', 'Deep', 'child-a1'),
    makeFolder('deleted-root', 'Deleted', null, {
      deletedAt: '2026-12-05T00:00:00.000Z',
    }),
  ];
  const notes = [
    makeNote('n-root', 'Root Note', null),
    makeNote('n-a', 'Note in Alpha', 'root-a'),
    makeNote('n-a1', 'Note in Sub A1', 'child-a1'),
    makeNote('n-b', 'Note in Beta', 'root-b'),
    makeNote('n-del', 'Deleted Note', 'root-a', {
      deletedAt: '2026-12-05T00:00:00.000Z',
    }),
  ];

  it('returns only direct child folders without unrelated or deleted items', () => {
    expect(getDirectChildFolders(folders, null).map((f) => f.id)).toEqual([
      'root-a',
      'root-b',
    ]);
    expect(getDirectChildFolders(folders, 'root-a').map((f) => f.id)).toEqual([
      'child-a1',
    ]);
    expect(getDirectChildFolders(folders, 'root-b')).toEqual([]);
  });

  it('returns only direct child notes without unrelated or deleted items', () => {
    expect(getDirectChildNotes(notes, null).map((n) => n.id)).toEqual(['n-root']);
    expect(getDirectChildNotes(notes, 'root-a').map((n) => n.id)).toEqual(['n-a']);
    expect(getDirectChildNotes(notes, 'child-a1').map((n) => n.id)).toEqual(['n-a1']);
  });

  it('computes accurate direct item counts and labels', () => {
    const counts = computeDirectFolderItemCounts(folders, notes);
    expect(counts.get('root-a')).toEqual({
      folderCount: 1,
      noteCount: 1,
      totalCount: 2,
    });
    expect(counts.get('root-b')).toEqual({
      folderCount: 0,
      noteCount: 1,
      totalCount: 1,
    });
    expect(counts.get('deleted-root')).toBeUndefined();

    expect(formatExplorerItemCount(counts.get('root-a'))).toBe('1 folder · 1 note');
    expect(formatExplorerItemCount(counts.get('root-b'))).toBe('1 note');
    expect(formatExplorerItemCount(undefined)).toBe('Empty');
    expect(formatExplorerItemCount({ folderCount: 2, noteCount: 0, totalCount: 2 })).toBe(
      '2 folders',
    );
  });
});

describe('filterAndSortExplorerFolders and filterAndSortExplorerNotes', () => {
  it('filters by query and sorts folders by name or modified date', () => {
    const folders = [
      makeFolder('1', 'Zeta', null, { updatedAt: '2026-12-03T00:00:00.000Z' }),
      makeFolder('2', 'alpha', null, { updatedAt: '2026-12-01T00:00:00.000Z' }),
      makeFolder('3', 'Beta', null, { updatedAt: '2026-12-05T00:00:00.000Z' }),
    ];

    expect(
      filterAndSortExplorerFolders(folders, '', 'name', 'asc').map((f) => f.id),
    ).toEqual(['2', '3', '1']);
    expect(
      filterAndSortExplorerFolders(folders, '', 'name', 'desc').map((f) => f.id),
    ).toEqual(['1', '3', '2']);
    expect(
      filterAndSortExplorerFolders(folders, '', 'modified', 'desc').map((f) => f.id),
    ).toEqual(['3', '1', '2']);
    expect(
      filterAndSortExplorerFolders(folders, 'ET', 'name', 'asc').map((f) => f.id),
    ).toEqual(['3', '1']);
  });

  it('filters notes by title or content and sorts by name or modified date', () => {
    const notes = [
      makeNote('1', 'Summary', null, {
        content: 'Transformers attention mechanism',
        updatedAt: '2026-12-02T00:00:00.000Z',
      }),
      makeNote('2', 'Algorithms', null, {
        content: 'Dynamic programming',
        updatedAt: '2026-12-04T00:00:00.000Z',
      }),
      makeNote('3', 'Notes', null, {
        content: 'Graph theory',
        updatedAt: '2026-12-01T00:00:00.000Z',
      }),
    ];

    expect(
      filterAndSortExplorerNotes(notes, '', 'name', 'asc').map((n) => n.id),
    ).toEqual(['2', '3', '1']);
    expect(
      filterAndSortExplorerNotes(notes, '', 'modified', 'desc').map((n) => n.id),
    ).toEqual(['2', '1', '3']);
    expect(
      filterAndSortExplorerNotes(notes, 'attention', 'name', 'asc').map((n) => n.id),
    ).toEqual(['1']);
  });
});

describe('getNoteFileTypeInfo', () => {
  it('classifies markdown, plain text, code, and canvas notes', () => {
    expect(getNoteFileTypeInfo(makeNote('m', 'Readme.md'))).toEqual({
      kind: 'markdown',
      label: 'Markdown',
      badge: 'MD',
    });

    expect(
      getNoteFileTypeInfo(makeNote('t', 'Draft', null, { type: 'text' })),
    ).toEqual({
      kind: 'text',
      label: 'Plain text',
      badge: 'TXT',
    });

    expect(
      getNoteFileTypeInfo(
        makeNote('c', 'main.py', null, { type: 'code', language: 'python' }),
      ),
    ).toEqual({
      kind: 'code',
      label: 'Python',
      badge: 'PY',
    });

    expect(
      getNoteFileTypeInfo(makeNote('cv', 'Sketch', null, { type: 'canvas' })),
    ).toEqual({
      kind: 'canvas',
      label: 'Canvas',
      badge: 'CANVAS',
    });
  });
});

describe('resolveTargetFolderId with currentFolderId', () => {
  const folders = [
    makeFolder('f-current', 'Current Explorer Folder'),
    makeFolder('f-note', 'Active Note Folder'),
    makeFolder('f-isolated', 'Isolated Folder'),
  ];
  const notes = [makeNote('n-1', 'Note 1', 'f-note')];

  const base: TargetFolderResolutionState = {
    isolatedFolderId: null,
    selectedFolderFilterId: null,
    currentFolderId: 'f-current',
    activeNoteId: null,
    secondaryNoteId: null,
    splitViewOpen: false,
    activePane: 'left',
    notes,
    folders,
  };

  it('uses currentFolderId when no note is open', () => {
    expect(resolveTargetFolderId(base)).toBe('f-current');
  });

  it('prefers activeNote.folderId and isolatedFolderId over currentFolderId', () => {
    expect(resolveTargetFolderId({ ...base, activeNoteId: 'n-1' })).toBe('f-note');
    expect(
      resolveTargetFolderId({
        ...base,
        activeNoteId: 'n-1',
        isolatedFolderId: 'f-isolated',
      }),
    ).toBe('f-isolated');
  });
});
