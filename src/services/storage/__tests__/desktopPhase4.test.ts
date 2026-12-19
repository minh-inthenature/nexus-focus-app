import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isLocalRunnableLanguage,
  runLocalDesktopCode,
} from '@/features/notes/utils/codeRunner';
import { getPlatform, resetPlatformForTests } from '@/platform';
import {
  buildFullBackupZipBlob,
  inspectBackupArchive,
} from '@/services/storage/backup.service';
import type {
  AttachmentRecord,
  CalendarEventRecord,
  FolderRecord,
  NoteRecord,
  TaskRecord,
} from '@/services/storage/db';
import {
  isAutoBackupDue,
  runLocalAutoBackupNow,
} from '@/services/storage/localBackup.service';
import { useDesktopSettingsStore } from '@/stores/useDesktopSettingsStore';

describe('Phase 4 Desktop-Exclusive Local Capabilities', () => {
  beforeEach(() => {
    resetPlatformForTests();
    useDesktopSettingsStore.setState({
      localCodeExecutionEnabled: false,
      cCompilerPath: '',
      cppCompilerPath: '',
      pythonPath: '',
      codeExecutionTimeoutMs: 10_000,
      autoBackupEnabled: false,
      autoBackupDirectory: null,
      autoBackupSchedule: 'daily',
      autoBackupRetentionCount: 7,
      lastAutoBackupAt: null,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    resetPlatformForTests();
  });

  it('keeps local code execution opt-in and blocks execution when disabled or non-desktop', async () => {
    expect(isLocalRunnableLanguage('c')).toBe(true);
    expect(isLocalRunnableLanguage('cpp')).toBe(true);
    expect(isLocalRunnableLanguage('python')).toBe(true);
    expect(isLocalRunnableLanguage('sql')).toBe(false);

    // Web runtime cannot execute local compilers
    const webRes = await runLocalDesktopCode({
      runId: 'run-web',
      language: 'python',
      code: 'print(1)',
    });
    expect(webRes.ok).toBe(false);
    expect(webRes.error).toMatch(/only available on Nexus Desktop/i);

    // Desktop runtime with localCodeExecutionEnabled = false refuses execution
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
    resetPlatformForTests();
    const disabledRes = await runLocalDesktopCode({
      runId: 'run-disabled',
      language: 'python',
      code: 'print(1)',
    });
    expect(disabledRes.ok).toBe(false);
    expect(disabledRes.error).toMatch(/disabled/i);
  });

  it('invokes structured desktop IPC for C, C++, and Python when explicitly enabled', async () => {
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
    useDesktopSettingsStore.getState().setLocalCodeExecutionEnabled(true);
    useDesktopSettingsStore.getState().setToolchainPath('python', '/usr/bin/python3');
    useDesktopSettingsStore.getState().setCodeExecutionTimeoutMs(15_000);

    const platform = getPlatform();
    const runSpy = vi
      .spyOn(platform.desktop!, 'runLocalCode')
      .mockResolvedValue({
        ok: true,
        stage: 'run',
        stdout: '42\n',
        stderr: '',
        exitCode: 0,
        durationMs: 18,
        languageVersion: 'Python 3.12.0',
      });

    const res = await runLocalDesktopCode({
      runId: 'run-py-1',
      language: 'python',
      code: 'print(42)',
      stdin: '',
    });

    expect(runSpy).toHaveBeenCalledWith({
      runId: 'run-py-1',
      language: 'python',
      code: 'print(42)',
      stdin: '',
      timeoutMs: 15_000,
      overrides: { pythonPath: '/usr/bin/python3' },
    });
    expect(res.ok).toBe(true);
    expect(res.stdout).toBe('42\n');
  });

  it('evaluates daily and weekly auto-backup schedules accurately', () => {
    const now = Date.parse('2026-12-19T12:00:00.000Z');
    expect(isAutoBackupDue('daily', null, now)).toBe(true);
    expect(
      isAutoBackupDue('daily', '2026-12-19T06:00:00.000Z', now),
    ).toBe(false);
    expect(
      isAutoBackupDue('daily', '2026-12-18T11:59:00.000Z', now),
    ).toBe(true);
    expect(
      isAutoBackupDue('weekly', '2026-12-15T12:00:00.000Z', now),
    ).toBe(false);
    expect(
      isAutoBackupDue('weekly', '2026-12-12T11:00:00.000Z', now),
    ).toBe(true);
  });

  it('verifies populated workspace backup integrity and enforces retention >= 1 on Desktop', async () => {
    const folders: FolderRecord[] = [
      {
        id: 'f-1',
        name: 'Research',
        parentId: null,
        revision: 1,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ];
    const notes: NoteRecord[] = [
      {
        id: 'n-1',
        folderId: 'f-1',
        title: 'Paper Notes',
        content: '# Theorem\n\n[paper.pdf](nexus-attachment://att-1)',
        type: 'markdown',
        isFavorite: true,
        isDaily: false,
        revision: 2,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-02T00:00:00.000Z',
      },
    ];
    const attachments: AttachmentRecord[] = [
      {
        id: 'att-1',
        noteId: 'n-1',
        fileName: 'paper.pdf',
        mimeType: 'application/pdf',
        size: 11,
        data: new Blob(['%PDF-1.4...'], { type: 'application/pdf' }),
        createdAt: '2026-12-01T00:00:00.000Z',
      },
    ];
    const tasks: TaskRecord[] = [
      {
        id: 't-1',
        userId: 'user-a',
        title: 'Write proofs',
        status: 'todo',
        priority: 'high',
        tags: ['research'],
        linkedNoteIds: ['n-1'],
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
        revision: 1,
      },
    ];
    const calendarEvents: CalendarEventRecord[] = [
      {
        id: 'e-1',
        userId: 'user-a',
        title: 'Lab Seminar',
        startAt: '2026-12-19T14:00:00.000Z',
        endAt: '2026-12-19T15:00:00.000Z',
        allDay: false,
        category: 'study',
        linkedNoteIds: ['n-1'],
        linkedTaskIds: ['t-1'],
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
        revision: 1,
      },
    ];

    // Verify full populated snapshot packs & validates cleanly
    const { blob, manifest } = await buildFullBackupZipBlob({
      folders,
      notes,
      attachments,
      tasks,
      calendarEvents,
    });
    const inspected = await inspectBackupArchive(blob);
    expect(inspected.notes).toHaveLength(1);
    expect(inspected.folders).toHaveLength(1);
    expect(inspected.attachmentsMeta).toHaveLength(1);
    expect(inspected.tasks).toHaveLength(1);
    expect(inspected.calendarEvents).toHaveLength(1);

    // Retention clamp enforces >= 1 even if set to 0
    useDesktopSettingsStore.getState().setAutoBackupRetentionCount(0);
    expect(useDesktopSettingsStore.getState().autoBackupRetentionCount).toBe(1);

    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
    useDesktopSettingsStore.getState().setAutoBackupDirectory('D:\\Backups\\Nexus');

    const backupSvc = await import('@/services/storage/backup.service');
    vi.spyOn(backupSvc, 'buildFullBackupZipBlob').mockResolvedValue({
      blob,
      manifest,
    });

    const platform = getPlatform();
    const writeSpy = vi
      .spyOn(platform.desktop!, 'writeLocalBackup')
      .mockResolvedValue({
        writtenPath: 'D:\\Backups\\Nexus\\nexus-auto-backup-test.zip',
        prunedCount: 0,
      });

    const runRes = await runLocalAutoBackupNow();
    expect(writeSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        directory: 'D:\\Backups\\Nexus',
        retentionCount: 1,
      }),
    );
    expect(runRes.manifest.counts.notes).toBe(1);
    expect(useDesktopSettingsStore.getState().lastAutoBackupAt).toBe(
      manifest.exportedAt,
    );
  });

  it('routes Web filesystem saveFile without failing when desktop APIs are absent', async () => {
    const platform = getPlatform();
    expect(platform.runtime.isDesktop).toBe(false);
    expect(platform.desktop).toBeUndefined();
    const res = await platform.filesystem.saveFile({
      defaultFileName: 'note.md',
      data: '# Hello',
    });
    expect(res).toEqual({ saved: false }); // no `document` in pure Node Vitest
  });
});
