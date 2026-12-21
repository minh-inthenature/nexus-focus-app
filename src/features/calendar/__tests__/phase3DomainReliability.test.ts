import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  exportEventsToIcs,
  extractIcsFilesFromUploads,
} from '../utils/icsCalendar';
import { getTimedEventSlotMetrics } from '../utils/calendarDateUtils';
import { validateTaskDates } from '@/features/tasks/utils/taskFilters';
import { calculateHabitStreak } from '@/features/habits/utils/habitUtils';

describe('AUD-022 & AUD-039 — ICS safety, DST slot math, task dates, and habit empty days', () => {
  it('strips CRLF injection payloads from ICS non-text properties', () => {
    const ics = exportEventsToIcs([
      {
        id: 'ev-1',
        userId: 'u-1',
        title: 'Normal\rMeeting',
        startAt: '2026-12-20T10:00:00.000Z',
        endAt: '2026-12-20T11:00:00.000Z',
        allDay: false,
        category: 'work',
        googleEventId: 'ics:evil\r\nBEGIN:VALARM\r\nEND:VALARM',
        linkedNoteIds: [],
        linkedTaskIds: [],
        createdAt: '2026-12-20T09:00:00.000Z',
        updatedAt: '2026-12-20T09:00:00.000Z',
        revision: 1,
      },
    ]);

    expect(ics.match(/^BEGIN:VEVENT$/gm)).toHaveLength(1);
    expect(ics).not.toMatch(/^BEGIN:VALARM$/m);
    expect(ics).toContain('SUMMARY:Normal\\nMeeting');
  });

  it('rejects oversized .ics.zip uploads exceeding entry count limit', async () => {
    const zip = new JSZip();
    for (let i = 0; i < 51; i += 1) {
      zip.file(`cal-${i}.ics`, 'BEGIN:VCALENDAR\r\nEND:VCALENDAR');
    }
    const blob = await zip.generateAsync({ type: 'blob' });
    const file = new File([blob], 'many.zip', { type: 'application/zip' });
    await expect(extractIcsFilesFromUploads([file])).rejects.toThrow(/50/);
  });

  it('returns safe non-NaN slot metrics on invalid ISO timestamps and validates task dates strictly', () => {
    const bad = getTimedEventSlotMetrics(
      { startAt: 'invalid', endAt: 'invalid' },
      '2026-12-20',
    );
    expect(Number.isNaN(bad.startMinute)).toBe(false);
    expect(Number.isNaN(bad.topPercent)).toBe(false);

    expect(validateTaskDates('2026-02-31')).toMatch(/valid/i);
    expect(validateTaskDates('2026-02-28', '2026-03-01')).toBeNull();
  });

  it('handles custom_days habits with empty targetDays without long loops', () => {
    const t0 = performance.now();
    const streak = calculateHabitStreak(
      { frequency: 'custom_days', targetDays: [] },
      new Set(['2026-12-20']),
      '2026-12-20',
    );
    const elapsedMs = performance.now() - t0;
    expect(streak).toBe(1);
    expect(elapsedMs).toBeLessThan(100);
  });
});
