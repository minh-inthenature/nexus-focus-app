import { describe, expect, it, vi } from 'vitest';
import { getSyncBadge } from '@/components/navigation/syncBadge';
import type { CalendarEventRecord } from '@/services/storage/db';
import {
  buildCanonicalCalendarEventRow,
  CALENDAR_EVENTS_TABLE,
  deleteCalendarEventRowFromSupabase,
  mapRemoteCalendarRowToMetadata,
  mapRemoteCalendarRows,
  upsertCalendarEventRowToSupabase,
} from '../calendarEventsSync';

function makeLocalEvent(
  overrides: Partial<CalendarEventRecord> = {},
): CalendarEventRecord {
  return {
    id: 'ev-123',
    userId: 'user-1',
    title: 'Physics Study Block',
    description: 'Electrostatics chapter',
    location: 'Room 204',
    startAt: '2026-11-29T09:00:00.000Z',
    endAt: '2026-11-29T10:30:00.000Z',
    allDay: false,
    category: 'personal',
    color: 'sage',
    linkedNoteIds: ['note-1'],
    linkedTaskIds: ['task-1'],
    createdAt: '2026-11-29T08:00:00.000Z',
    updatedAt: '2026-11-29T08:30:00.000Z',
    revision: 2,
    ...overrides,
  };
}

describe('calendar_events column mapping and sync helpers', () => {
  it('maps local events to exact Supabase calendar_events columns with sage default', () => {
    const payload = buildCanonicalCalendarEventRow(
      makeLocalEvent({ color: undefined, linkedNoteIds: [], linkedTaskIds: [] }),
      'user-42',
    );

    expect(payload).toEqual({
      id: 'ev-123',
      user_id: 'user-42',
      title: 'Physics Study Block',
      description: 'Electrostatics chapter',
      location: 'Room 204',
      start_time: '2026-11-29T09:00:00.000Z',
      end_time: '2026-11-29T10:30:00.000Z',
      all_day: false,
      color: 'sage',
      linked_note_id: null,
      linked_task_id: null,
      updated_at: '2026-11-29T08:30:00.000Z',
    });
  });

  it('maps both canonical (start_time) and legacy (start_at) calendar_events rows cleanly', () => {
    const canonical = mapRemoteCalendarRowToMetadata(
      {
        id: 'ev-a',
        user_id: 'user-1',
        title: 'Sprint Review',
        description: null,
        location: 'Online',
        start_time: '2026-11-29T14:00:00.000Z',
        end_time: '2026-11-29T15:00:00.000Z',
        all_day: false,
        color: null,
        linked_note_id: 'note-9',
        linked_task_id: 'task-4',
        updated_at: '2026-11-29T12:00:00.000Z',
      },
      'fallback-user',
    );

    expect(canonical).toMatchObject({
      id: 'ev-a',
      userId: 'user-1',
      title: 'Sprint Review',
      location: 'Online',
      startAt: '2026-11-29T14:00:00.000Z',
      endAt: '2026-11-29T15:00:00.000Z',
      color: 'sage',
      linkedNoteIds: ['note-9'],
      linkedTaskIds: ['task-4'],
      updatedAt: '2026-11-29T12:00:00.000Z',
    });

    const filtered = mapRemoteCalendarRows([
      {
        id: 'ev-valid',
        user_id: 'u1',
        title: 'Legacy Row',
        start_at: '2026-11-30T10:00:00.000Z',
        end_at: '2026-11-30T11:00:00.000Z',
        linked_note_ids: ['n1'],
        linked_task_ids: [],
        updated_at: '2026-11-29T12:00:00.000Z',
      },
      { id: 'ev-missing-dates', user_id: 'u1', title: 'Bad Row' },
    ]);
    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.startAt).toBe('2026-11-30T10:00:00.000Z');
    expect(filtered[0]?.linkedNoteIds).toEqual(['n1']);
  });

  it('upserts and deletes directly against the calendar_events table', async () => {
    const upsertSpy = vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        maybeSingle: vi.fn().mockResolvedValue({
          data: { updated_at: '2026-11-29T08:31:00.000Z' },
          error: null,
        }),
      }),
    });
    const eqIdSpy = vi.fn().mockResolvedValue({ error: null });
    const eqUserSpy = vi.fn().mockReturnValue({ eq: eqIdSpy });
    const deleteSpy = vi.fn().mockReturnValue({ eq: eqUserSpy });
    const fromSpy = vi.fn().mockReturnValue({
      upsert: upsertSpy,
      delete: deleteSpy,
    });

    const fakeClient = { from: fromSpy } as unknown as NonNullable<
      ReturnType<typeof import('@/services/auth/supabase.client').getSupabaseClient>
    >;

    const ev = makeLocalEvent();
    const res = await upsertCalendarEventRowToSupabase(fakeClient, ev, 'user-1');

    expect(fromSpy).toHaveBeenCalledWith(CALENDAR_EVENTS_TABLE);
    expect(upsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'ev-123',
        user_id: 'user-1',
        start_time: '2026-11-29T09:00:00.000Z',
        end_time: '2026-11-29T10:30:00.000Z',
        color: 'sage',
        linked_note_id: 'note-1',
        linked_task_id: 'task-1',
      }),
      { onConflict: 'id' },
    );
    expect(res.updated_at).toBe('2026-11-29T08:31:00.000Z');

    await deleteCalendarEventRowFromSupabase(fakeClient, 'ev-123', 'user-1');
    expect(deleteSpy).toHaveBeenCalled();
    expect(eqUserSpy).toHaveBeenCalledWith('user_id', 'user-1');
    expect(eqIdSpy).toHaveBeenCalledWith('id', 'ev-123');
  });

  it('does not leave the sidebar badge stuck on Syncing... once idle', () => {
    expect(
      getSyncBadge(
        {
          state: 'idle',
          pendingCount: 2,
          failedCount: 0,
          conflictCount: 0,
          isOnline: true,
        },
        true,
      ),
    ).toEqual({
      tone: 'synced',
      label: 'Synced',
    });
  });
});
