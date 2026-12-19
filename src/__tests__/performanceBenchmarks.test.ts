import { describe, expect, it } from 'vitest';
import {
  countWordsAndChars,
  extractTags,
  extractWikiLinks,
} from '@/features/notes/utils/markdown';
import { searchNotes } from '@/features/notes/utils/search';
import type {
  CalendarEventRecord,
  FolderRecord,
  NoteRecord,
  TaskRecord,
} from '@/services/storage/db';
import { buildSyncPlan } from '@/services/sync/syncPlanner';
import type { SyncChange } from '@/services/sync/syncTypes';

describe('Phase 5 Performance Benchmarks (Node / Vitest CPU Baseline)', () => {
  it('parses a ~100 KB Markdown note with tags and wiki-links well under 250ms', () => {
    const section =
      '## Distributed Consensus Notes\n' +
      'See [[Raft Paper]] and [[Paxos Made Simple]] for #distributed-systems and #local-first details.\n' +
      'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(3) +
      '\n\n';
    const largeMarkdown = section.repeat(350); // ~100 KB
    expect(largeMarkdown.length).toBeGreaterThan(95_000);

    const start = performance.now();
    const tags = extractTags(largeMarkdown);
    const links = extractWikiLinks(largeMarkdown);
    const metrics = countWordsAndChars(largeMarkdown);
    const elapsedMs = performance.now() - start;

    console.info(
      `[benchmark] large_note_parse (${Math.round(largeMarkdown.length / 1024)} KB): ${elapsedMs.toFixed(2)} ms`,
    );

    expect(tags).toEqual(['distributed-systems', 'local-first']);
    expect(links.length).toBeGreaterThan(0);
    expect(metrics.words).toBeGreaterThan(10_000);
    expect(elapsedMs).toBeLessThan(250);
  });

  it('searches 2,000 notes across nested folders well under 250ms', () => {
    const folders: FolderRecord[] = Array.from({ length: 20 }, (_, i) => ({
      id: `folder-${i}`,
      name: `Topic ${i}`,
      parentId: i > 0 ? `folder-${Math.floor((i - 1) / 3)}` : null,
      revision: 1,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    }));

    const notes: NoteRecord[] = [];
    const noteTagsMap = new Map<string, readonly string[]>();

    for (let i = 0; i < 2000; i += 1) {
      const id = `note-${i}`;
      const isMatch = i % 100 === 0;
      notes.push({
        id,
        folderId: `folder-${i % 20}`,
        title: isMatch ? `Quantum Architecture #${i}` : `Workspace Note #${i}`,
        content: isMatch
          ? 'Detailed analysis of quantum error correction and stabilizer codes.'
          : 'Routine study log and implementation checklist for local-first storage.',
        type: 'markdown',
        isFavorite: i % 10 === 0,
        isDaily: false,
        revision: 1,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-10T00:00:00.000Z',
      });
      noteTagsMap.set(id, isMatch ? ['quantum', 'research'] : ['general']);
    }

    const start = performance.now();
    const results = searchNotes({
      notes,
      folders,
      noteTagsMap,
      query: 'quantum',
    });
    const elapsedMs = performance.now() - start;

    console.info(
      `[benchmark] global_note_search (2000 notes): ${elapsedMs.toFixed(2)} ms`,
    );

    expect(results).toHaveLength(20);
    expect(elapsedMs).toBeLessThan(250);
  });

  it('computes deterministic sync plan across 1,000 entities well under 250ms', () => {
    const localNotes: NoteRecord[] = [];
    const localTasks: TaskRecord[] = [];
    const localCalendarEvents: CalendarEventRecord[] = [];
    const pendingChanges: SyncChange[] = [];

    for (let i = 0; i < 400; i += 1) {
      localNotes.push({
        id: `n-${i}`,
        folderId: null,
        title: `Note ${i}`,
        content: `Body ${i}`,
        type: 'markdown',
        isFavorite: false,
        isDaily: false,
        revision: 1,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      });
      if (i < 100) {
        pendingChanges.push({
          id: `chg-n-${i}`,
          entityType: 'note',
          entityId: `n-${i}`,
          operation: 'create',
          localRevision: 1,
          createdAt: '2026-12-01T00:00:00.000Z',
          status: 'pending',
          retryCount: 0,
        });
      }
    }

    for (let i = 0; i < 300; i += 1) {
      localTasks.push({
        id: `t-${i}`,
        userId: 'u-1',
        title: `Task ${i}`,
        status: 'todo',
        priority: 'medium',
        tags: [],
        linkedNoteIds: [`n-${i}`],
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
        revision: 1,
      });
    }

    for (let i = 0; i < 300; i += 1) {
      localCalendarEvents.push({
        id: `e-${i}`,
        userId: 'u-1',
        title: `Event ${i}`,
        startAt: '2026-12-19T10:00:00.000Z',
        endAt: '2026-12-19T11:00:00.000Z',
        allDay: false,
        category: 'work',
        linkedNoteIds: [`n-${i}`],
        linkedTaskIds: [`t-${i}`],
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
        revision: 1,
      });
    }

    const start = performance.now();
    const plan = buildSyncPlan({
      localNotes,
      localFolders: [],
      localAttachments: [],
      localMappings: [],
      localTasks,
      localCalendarEvents,
      remoteCloudNotes: [],
      pendingChanges,
      remoteFolders: [],
      remoteMappings: [],
      remoteAttachments: [],
      remoteTasks: [],
      remoteCalendarEvents: [],
      driveFiles: [],
      includeDriveSync: false,
      includeCloudNotesSync: true,
    });
    const elapsedMs = performance.now() - start;

    console.info(
      `[benchmark] sync_plan_1000_entities: ${elapsedMs.toFixed(2)} ms (actions=${plan.actions.length})`,
    );

    expect(plan.actions.length).toBeGreaterThanOrEqual(400);
    expect(elapsedMs).toBeLessThan(250);
  });
});
