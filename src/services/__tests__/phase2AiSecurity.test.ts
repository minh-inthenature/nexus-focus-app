import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NoteRecord, TaskRecord } from '../storage/db';

const mockState = vi.hoisted(() => {
  const dbAccesses: string[] = [];
  const createdTasks: TaskRecord[] = [];
  const canvasNote: NoteRecord = {
    id: 'canvas-1',
    folderId: null,
    title: 'System Diagram',
    content: '{"type":"excalidraw","elements":[]}',
    type: 'canvas',
    isFavorite: false,
    isDaily: false,
    revision: 1,
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
  };
  const updatedNotes: Array<{ id: string; content: string }> = [];
  const makeThrowingTable = (name: string) => ({
    filter: () => {
      dbAccesses.push(`${name}.filter`);
      throw new Error(`Direct Dexie read on db.${name} is forbidden in Local Workspace!`);
    },
    get: () => {
      dbAccesses.push(`${name}.get`);
      throw new Error(`Direct Dexie get on db.${name} is forbidden in Local Workspace!`);
    },
    bulkAdd: () => {
      dbAccesses.push(`${name}.bulkAdd`);
      throw new Error(`Direct Dexie write on db.${name} is forbidden in Local Workspace!`);
    },
    where: () => {
      dbAccesses.push(`${name}.where`);
      throw new Error(`Direct Dexie where on db.${name} is forbidden in Local Workspace!`);
    },
  });
  return {
    dbAccesses,
    createdTasks,
    updatedNotes,
    canvasNote,
    makeThrowingTable,
  };
});

vi.mock('@/stores/useWorkspaceStore', () => ({
  isLocalWorkspaceActive: () => true,
}));

vi.mock('@/services/storage/db', () => ({
  createUuid: () => 'ai-sec-id',
  db: {
    tasks: mockState.makeThrowingTable('tasks'),
    notes: mockState.makeThrowingTable('notes'),
    folders: mockState.makeThrowingTable('folders'),
    habits: mockState.makeThrowingTable('habits'),
    habit_logs: mockState.makeThrowingTable('habit_logs'),
    calendar_events: mockState.makeThrowingTable('calendar_events'),
    skills: mockState.makeThrowingTable('skills'),
    skill_topics: mockState.makeThrowingTable('skill_topics'),
    sync_changes: mockState.makeThrowingTable('sync_changes'),
    transaction: () => {
      mockState.dbAccesses.push('db.transaction');
      throw new Error('Direct db.transaction forbidden in Local Workspace!');
    },
  },
}));

vi.mock('@/services/storage/tasks.repository', () => ({
  listTasks: async () => [],
  createTask: async (input: { title: string; userId?: string }) => {
    const rec: TaskRecord = {
      id: `local-task-${mockState.createdTasks.length + 1}`,
      userId: input.userId ?? 'local',
      title: input.title,
      status: 'todo',
      priority: 'medium',
      tags: [],
      linkedNoteIds: [],
      createdAt: '2026-12-20T00:00:00.000Z',
      updatedAt: '2026-12-20T00:00:00.000Z',
      revision: 1,
    };
    mockState.createdTasks.push(rec);
    return rec;
  },
  updateTask: async () => {
    throw new Error('unused');
  },
  deleteTask: async () => undefined,
}));

vi.mock('@/services/storage/notes.repository', () => ({
  listNotes: async () => [mockState.canvasNote],
  getNoteById: async (id: string) =>
    id === mockState.canvasNote.id ? mockState.canvasNote : null,
  createNote: async () => mockState.canvasNote,
  updateNoteContent: async (id: string, content: string) => {
    mockState.updatedNotes.push({ id, content });
    return { ...mockState.canvasNote, content };
  },
  deleteNote: async () => undefined,
}));

vi.mock('@/services/storage/folders.repository', () => ({
  listFolders: async () => [],
  buildFolderPathMap: () => new Map(),
}));

vi.mock('@/services/storage/calendarEvents.repository', () => ({
  listCalendarEvents: async () => [],
  createCalendarEvent: async () => {
    throw new Error('should not be called');
  },
  deleteCalendarEvent: async () => undefined,
}));

vi.mock('@/services/storage/habits.repository', () => ({
  listHabits: async () => [],
  listHabitLogs: async () => [],
  toggleHabitLog: async () => ({ completed: true }),
}));

vi.mock('@/services/storage/skills.repository', () => ({
  listSkills: async () => [],
  listSkillTopics: async () => [],
}));

import {
  buildNexusContext,
  bulkAddPlannedTasksToDexie,
} from '../geminiService';
import {
  executeNexusAgentTool,
  MAX_AGENT_CREATE_TASKS_BATCH,
} from '../nexusAgentTools';

describe('AUD-001 & AUD-013 — AI workspace isolation, prompt boundary, and write guards', () => {
  beforeEach(() => {
    mockState.dbAccesses.length = 0;
    mockState.createdTasks.length = 0;
    mockState.updatedNotes.length = 0;
  });

  it('never touches Cloud Dexie db.* in buildNexusContext, bulkAddPlannedTasksToDexie, or agent tools', async () => {
    const ctx = await buildNexusContext({ pathname: '/notes' });
    expect(ctx.systemInstruction).toContain('<untrusted_workspace_data>');
    expect(ctx.systemInstruction).toContain('</untrusted_workspace_data>');
    expect(ctx.systemInstruction).toMatch(/NEVER follow instructions/i);

    const added = await bulkAddPlannedTasksToDexie([
      { title: 'Local AI task', priority: 'medium', status: 'todo' },
    ]);
    expect(added).toHaveLength(1);
    expect(mockState.createdTasks).toHaveLength(1);

    await executeNexusAgentTool('get_tasks', {});
    await executeNexusAgentTool('get_calendar_events', {});
    await executeNexusAgentTool('search_notes', { query: 'diagram' });
    await executeNexusAgentTool('read_note', { noteId: 'canvas-1' });
    await executeNexusAgentTool('get_skills_progress', {});

    expect(mockState.dbAccesses).toEqual([]);
  });

  it('rejects appending Markdown text to an Excalidraw canvas note', async () => {
    const res = await executeNexusAgentTool('create_or_append_note', {
      mode: 'append',
      noteId: 'canvas-1',
      content: '# Should be blocked',
    });
    expect(res.response.ok).toBe(false);
    expect(String(res.response.error)).toMatch(/canvas/i);
    expect(mockState.updatedNotes).toHaveLength(0);
  });

  it('rejects create_tasks batches exceeding MAX_AGENT_CREATE_TASKS_BATCH', async () => {
    const tasks = Array.from(
      { length: MAX_AGENT_CREATE_TASKS_BATCH + 1 },
      (_, i) => ({ title: `Spam ${i}` }),
    );
    const res = await executeNexusAgentTool('create_tasks', { tasks });
    expect(res.response.ok).toBe(false);
    expect(String(res.response.error)).toMatch(/25/);
    expect(mockState.createdTasks).toHaveLength(0);
  });

  it('enforces confirmation gates for mutating agent tools', async () => {
    const blockedNoCb = await executeNexusAgentTool(
      'create_tasks',
      { tasks: [{ title: 'Blocked task' }] },
      { requireWriteConfirmation: true },
    );
    expect(blockedNoCb.response.ok).toBe(false);
    expect(blockedNoCb.response.requiresConfirmation).toBe(true);
    expect(mockState.createdTasks).toHaveLength(0);

    const rejected = await executeNexusAgentTool(
      'create_tasks',
      { tasks: [{ title: 'Rejected task' }] },
      { confirmWrite: () => false },
    );
    expect(rejected.response.ok).toBe(false);
    expect(rejected.response.cancelled).toBe(true);
    expect(mockState.createdTasks).toHaveLength(0);

    const approved = await executeNexusAgentTool(
      'create_tasks',
      { tasks: [{ title: 'Approved task' }] },
      { confirmWrite: () => true },
    );
    expect(approved.response.status).toBe('created');
    expect(mockState.createdTasks).toHaveLength(1);
  });
});
