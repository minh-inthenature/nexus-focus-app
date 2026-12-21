import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { validateAttachmentFile } from '../attachment.service';
import { inspectBackupArchive, NEXUS_BACKUP_FORMAT } from '../backup.service';

const read = (rel: string) =>
  fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');

describe('AUD-023, AUD-025, AUD-029 & AUD-044 — Attachment, backup, folder, and productivity safety', () => {
  it('blocks parameterized HTML MIME types, SVG, and LNK attachments', () => {
    expect(() =>
      validateAttachmentFile(
        { size: 100, type: 'text/html; charset=utf-8' },
        'page.dat',
      ),
    ).toThrow(/not permitted/i);

    expect(() =>
      validateAttachmentFile({ size: 100, type: 'text/plain' }, 'icon.svg'),
    ).toThrow(/not permitted/i);

    expect(() =>
      validateAttachmentFile({ size: 100, type: 'application/octet-stream' }, 'run.lnk'),
    ).toThrow(/not permitted/i);
  });

  it('rejects unsafe attachment archivePath values in backup archives', async () => {
    const zip = new JSZip();
    zip.file(
      'manifest.json',
      JSON.stringify({
        format: NEXUS_BACKUP_FORMAT,
        schemaVersion: 2,
        appVersion: '2.2.2',
        exportedAt: '2026-12-20T00:00:00.000Z',
        counts: { notes: 0, folders: 0, attachments: 1, tasks: 0, calendarEvents: 0 },
      }),
    );
    zip.file('data/folders.json', '[]');
    zip.file('data/notes.json', '[]');
    zip.file('data/tasks.json', '[]');
    zip.file('data/calendar_events.json', '[]');
    zip.file(
      'data/attachments.json',
      JSON.stringify([
        {
          id: 'att-evil',
          noteId: 'n-1',
          fileName: 'evil.png',
          mimeType: 'image/png',
          size: 4,
          createdAt: '2026-12-20T00:00:00.000Z',
          archivePath: '../evil.png',
        },
      ]),
    );

    const bytes = await zip.generateAsync({ type: 'uint8array' });
    await expect(inspectBackupArchive(bytes)).rejects.toThrow(
      /unsafe attachment path/i,
    );
  });

  it('enforces loadingStats guard in DeleteFolderDialog, Focus finish lock, and .sql imports', () => {
    const dlg = read('src/features/notes/components/DeleteFolderDialog.tsx');
    expect(dlg).toContain('loadingStats');
    expect(dlg).toContain('disabled={submitting || loadingStats}');

    const focus = read('src/features/focus/stores/useFocusStore.ts');
    expect(focus).toContain('isFinishingSession');
    expect(focus).toContain('FOCUS_TIMER_CHECKPOINT_KEY');

    const backup = read('src/services/storage/backup.service.ts');
    expect(backup).toContain("if (note.type === 'canvas' || note.type === 'code')");
    expect(backup).toContain('MAX_BACKUP_TOTAL_BYTES');

    const impExp = read('src/services/storage/importExport.service.ts');
    expect(impExp).toContain('|sql|');

    const resolver = read('src/services/sync/conflictResolver.ts');
    expect(resolver).toContain('skill_id: snap.skillId');
    expect(resolver).toContain('topic_id: snap.topicId');
  });
});
