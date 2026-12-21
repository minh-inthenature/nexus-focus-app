import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  googleEventToNexusRecord,
  planGoogleCalendarTwoWaySync,
} from '@/services/google-calendar/googleCalendarMapper';
import { mapRemoteCalendarRowToMetadata } from '../calendarEventsSync';
import { buildSyncPlan } from '../syncPlanner';
import type { CalendarEventRecord } from '@/services/storage/db';

const read = (rel: string) =>
  fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');

describe('AUD-007, AUD-024 & AUD-030 — Sync reliability, Google Calendar dedupe, and Edge crypto', () => {
  it('hydrates Google Calendar mapping fields from Supabase rows', () => {
    const meta = mapRemoteCalendarRowToMetadata({
      id: 'ev-1',
      user_id: 'u-1',
      title: 'Team Sync',
      start_at: '2026-12-20T10:00:00.000Z',
      end_at: '2026-12-20T11:00:00.000Z',
      google_event_id: 'g-123',
      google_calendar_id: 'primary',
      google_etag: '"etag-1"',
      google_updated_at: '2026-12-20T09:59:00.000Z',
      updated_at: '2026-12-20T10:00:00.000Z',
    });
    expect(meta.googleEventId).toBe('g-123');
    expect(meta.googleCalendarId).toBe('primary');
    expect(meta.googleEtag).toBe('"etag-1"');
    expect(meta.googleUpdatedAt).toBe('2026-12-20T09:59:00.000Z');
  });

  it('skips ICS events from Google Calendar pushes, reuses nexusEventId, and guards malformed dateTime', () => {
    const icsEvent: CalendarEventRecord = {
      id: 'local-ics-1',
      userId: 'u-1',
      title: 'Imported Lecture',
      startAt: '2026-12-20T08:00:00.000Z',
      endAt: '2026-12-20T09:00:00.000Z',
      allDay: false,
      category: 'study',
      googleEventId: 'ics:lecture-1@uni.edu',
      linkedNoteIds: [],
      linkedTaskIds: [],
      createdAt: '2026-12-20T07:00:00.000Z',
      updatedAt: '2026-12-20T07:00:00.000Z',
      revision: 1,
    };

    const plan = planGoogleCalendarTwoWaySync({
      localEvents: [icsEvent],
      remoteEvents: [],
      userId: 'u-1',
      calendarId: 'primary',
    });
    expect(plan.pushCreates).toHaveLength(0);
    expect(plan.pushUpdates).toHaveLength(0);
    expect(plan.pushDeletes).toHaveLength(0);

    const mapped = googleEventToNexusRecord(
      {
        id: 'g-tagged',
        summary: 'Tagged Event',
        start: { dateTime: '2026-12-20T10:00:00Z' },
        end: { dateTime: '2026-12-20T11:00:00Z' },
        extendedProperties: { private: { nexusEventId: 'shared-nexus-id' } },
      },
      { userId: 'u-1', calendarId: 'primary' },
    );
    expect(mapped?.id).toBe('shared-nexus-id');

    const malformed = googleEventToNexusRecord(
      {
        id: 'g-bad',
        summary: 'Broken',
        start: { dateTime: 'not-a-date' },
        end: { dateTime: 'also-bad' },
      },
      { userId: 'u-1', calendarId: 'primary' },
    );
    expect(malformed).toBeNull();
  });

  it('compares Postgres +00:00 and JS Z timestamps by epoch milliseconds without false churn', () => {
    const plan = buildSyncPlan({
      localNotes: [
        {
          id: 'note-ts',
          folderId: null,
          title: 'Same Instant',
          content: 'hello',
          isFavorite: false,
          isDaily: false,
          revision: 1,
          createdAt: '2026-12-20T10:00:00.123Z',
          updatedAt: '2026-12-20T10:00:00.123Z',
        },
      ],
      localFolders: [],
      localAttachments: [],
      localMappings: [],
      pendingChanges: [],
      remoteFolders: [],
      remoteMappings: [],
      remoteAttachments: [],
      driveFiles: [],
      remoteCloudNotes: [
        {
          id: 'note-ts',
          userId: 'u-1',
          folderId: null,
          title: 'Same Instant',
          content: 'hello',
          type: 'markdown',
          language: null,
          isFavorite: false,
          isDaily: false,
          dailyDate: null,
          revision: 1,
          createdAt: '2026-12-20T10:00:00.123+00:00',
          updatedAt: '2026-12-20T10:00:00.123+00:00',
          deletedAt: null,
        },
      ],
      includeDriveSync: false,
      includeCloudNotesSync: true,
    });
    expect(plan.actions).toHaveLength(0);
  });

  it('hardens Edge Function crypto, OAuth scope token checks, refresh token rotation, and fetch timeouts', () => {
    const cryptoSrc = read('supabase/functions/_shared/crypto.ts');
    expect(cryptoSrc).toMatch(/try\s*\{\s*rawKey = fromBase64\(secret\)/);
    expect(cryptoSrc).toContain('iv.byteLength !== 12');

    for (const file of [
      'supabase/functions/google-calendar-oauth/index.ts',
      'supabase/functions/google-drive-oauth/index.ts',
    ]) {
      const src = read(file);
      expect(src).toContain('grantedScope.split(/\\s+/)');
      expect(src).toContain('TOKEN_PERSIST_FAILED');
    }

    for (const file of [
      'supabase/functions/_shared/drive.ts',
      'supabase/functions/_shared/calendar.ts',
    ]) {
      const src = read(file);
      expect(src).toContain('refreshed.refresh_token');
      expect(src).toContain('TOKEN_PERSIST_FAILED');
    }

    expect(read('src/services/google-drive/google-drive.service.ts')).toContain(
      'AbortSignal.timeout(30_000)',
    );
    expect(read('src/services/google-calendar/google-calendar.service.ts')).toContain(
      'AbortSignal.timeout(30_000)',
    );
  });
});
