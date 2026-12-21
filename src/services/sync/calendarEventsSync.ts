import type { getSupabaseClient } from '@/services/auth/supabase.client';
import type { CalendarEventRecord, EventCategory } from '@/services/storage/db';
import type { RemoteCalendarEventMetadata } from './syncTypes';

export const CALENDAR_EVENTS_TABLE = 'calendar_events';

const VALID_CATEGORIES = new Set<EventCategory>([
  'study',
  'work',
  'personal',
  'meeting',
  'other',
]);

type SupabaseClientInstance = NonNullable<ReturnType<typeof getSupabaseClient>>;

function isMissingColumnSchemaError(error: {
  code?: string;
  message?: string;
}): boolean {
  return (
    error.code === 'PGRST204' ||
    error.code === '42703' ||
    /does not exist|schema cache|could not find the/i.test(error.message ?? '')
  );
}

/**
 * Maps a Supabase `calendar_events` row into Nexus's internal
 * `RemoteCalendarEventMetadata`, supporting both `start_time`/`end_time`/
 * `linked_note_id`/`linked_task_id` and legacy `start_at`/`end_at`/array columns.
 */
export function mapRemoteCalendarRowToMetadata(
  row: Record<string, unknown>,
  fallbackUserId = '',
): RemoteCalendarEventMetadata {
  const startAt =
    typeof row.start_time === 'string' && row.start_time.trim().length > 0
      ? row.start_time
      : typeof row.start_at === 'string'
        ? row.start_at
        : '';

  const endAt =
    typeof row.end_time === 'string' && row.end_time.trim().length > 0
      ? row.end_time
      : typeof row.end_at === 'string' && row.end_at.trim().length > 0
        ? row.end_at
        : startAt;

  const rawCategory =
    typeof row.category === 'string' ? row.category.toLowerCase() : '';
  const category: EventCategory = VALID_CATEGORIES.has(
    rawCategory as EventCategory,
  )
    ? (rawCategory as EventCategory)
    : 'personal';

  const color =
    typeof row.color === 'string' && row.color.trim().length > 0
      ? row.color.trim()
      : 'sage';

  const linkedNoteIds = Array.isArray(row.linked_note_ids)
    ? row.linked_note_ids.map(String).filter((id) => id.trim().length > 0)
    : typeof row.linked_note_id === 'string' &&
        row.linked_note_id.trim().length > 0
      ? [row.linked_note_id.trim()]
      : [];

  const linkedTaskIds = Array.isArray(row.linked_task_ids)
    ? row.linked_task_ids.map(String).filter((id) => id.trim().length > 0)
    : typeof row.linked_task_id === 'string' &&
        row.linked_task_id.trim().length > 0
      ? [row.linked_task_id.trim()]
      : [];

  const updatedAt =
    typeof row.updated_at === 'string' && row.updated_at.trim().length > 0
      ? row.updated_at
      : new Date().toISOString();

  const createdAt =
    typeof row.created_at === 'string' && row.created_at.trim().length > 0
      ? row.created_at
      : updatedAt;

  const rrule =
    typeof row.rrule === 'string' && row.rrule.trim().length > 0
      ? row.rrule.trim()
      : null;

  const exdates = Array.isArray(row.exdates)
    ? row.exdates.map(String).filter((d) => d.trim().length > 0)
    : [];

  const revision =
    typeof row.revision === 'number' && Number.isFinite(row.revision)
      ? row.revision
      : 1;

  return {
    id: String(row.id ?? ''),
    userId: String(row.user_id ?? fallbackUserId),
    title:
      typeof row.title === 'string' && row.title.trim().length > 0
        ? row.title
        : 'Untitled Event',
    description: typeof row.description === 'string' ? row.description : null,
    location: typeof row.location === 'string' ? row.location : null,
    startAt,
    endAt,
    allDay: Boolean(row.all_day),
    timezone: typeof row.timezone === 'string' ? row.timezone : null,
    category,
    color,
    linkedNoteIds,
    linkedTaskIds,
    rrule,
    exdates,
    googleEventId:
      typeof row.google_event_id === 'string' && row.google_event_id.trim().length > 0
        ? row.google_event_id.trim()
        : null,
    googleCalendarId:
      typeof row.google_calendar_id === 'string' && row.google_calendar_id.trim().length > 0
        ? row.google_calendar_id.trim()
        : null,
    googleEtag:
      typeof row.google_etag === 'string' && row.google_etag.trim().length > 0
        ? row.google_etag.trim()
        : null,
    googleUpdatedAt:
      typeof row.google_updated_at === 'string' && row.google_updated_at.trim().length > 0
        ? row.google_updated_at.trim()
        : null,
    revision,
    createdAt,
    updatedAt,
    deletedAt: typeof row.deleted_at === 'string' ? row.deleted_at : null,
  };
}

/**
 * Builds the canonical Supabase `calendar_events` upsert payload matching
 * `(id, user_id, title, description, location, start_time, end_time, all_day,
 * color, linked_note_id, linked_task_id, updated_at)`.
 */
export function buildCanonicalCalendarEventRow(
  event: CalendarEventRecord,
  userId: string,
) {
  return {
    id: event.id,
    user_id: userId,
    title: event.title,
    description: event.description ?? null,
    location: event.location ?? null,
    start_time: event.startAt,
    end_time: event.endAt,
    all_day: event.allDay,
    color:
      event.color && event.color !== 'default'
        ? event.color
        : 'sage',
    linked_note_id: event.linkedNoteIds[0] ?? null,
    linked_task_id: event.linkedTaskIds[0] ?? null,
    updated_at: event.updatedAt,
  };
}

function buildLegacyCalendarEventRow(
  event: CalendarEventRecord,
  userId: string,
  revision: number,
) {
  return {
    id: event.id,
    user_id: userId,
    title: event.title,
    description: event.description ?? null,
    location: event.location ?? null,
    start_at: event.startAt,
    end_at: event.endAt,
    all_day: event.allDay,
    timezone: event.timezone ?? null,
    category: event.category,
    color:
      event.color && event.color !== 'default'
        ? event.color
        : 'sage',
    linked_note_ids: [...event.linkedNoteIds],
    linked_task_ids: [...event.linkedTaskIds],
    revision,
    google_event_id: event.googleEventId ?? null,
    google_calendar_id: event.googleCalendarId ?? null,
    google_etag: event.googleEtag ?? null,
    google_updated_at: event.googleUpdatedAt ?? null,
    created_at: event.createdAt,
    updated_at: event.updatedAt,
    deleted_at: null,
  };
}

/**
 * Upserts a local calendar event into Supabase `calendar_events`, gracefully
 * falling back to legacy column names only if the live schema requires them.
 */
export async function upsertCalendarEventRowToSupabase(
  client: SupabaseClientInstance,
  event: CalendarEventRecord,
  userId: string,
  overrideRevision?: number,
): Promise<{ updated_at: string; revision: number }> {
  const nextRevision = overrideRevision ?? event.revision;
  const canonicalPayload = buildCanonicalCalendarEventRow(event, userId);
  const legacyPayload = buildLegacyCalendarEventRow(event, userId, nextRevision);
  const hasRecurrence =
    Boolean(event.rrule) || Boolean(event.exdates && event.exdates.length > 0);
  const recurrenceFields = {
    rrule: event.rrule ?? null,
    exdates: event.exdates ? [...event.exdates] : [],
  };

  const candidates: Array<{
    payload: Record<string, unknown>;
    selectColumns: string;
  }> = [
    ...(hasRecurrence
      ? [
          {
            payload: { ...canonicalPayload, ...recurrenceFields },
            selectColumns: '*',
          },
        ]
      : []),
    { payload: canonicalPayload, selectColumns: '*' },
    {
      payload: { ...legacyPayload, ...recurrenceFields },
      selectColumns: 'updated_at, revision',
    },
    { payload: legacyPayload, selectColumns: 'updated_at, revision' },
  ];

  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i]!;
    const res = await client
      .from(CALENDAR_EVENTS_TABLE)
      .upsert(candidate.payload, { onConflict: 'id' })
      .select(candidate.selectColumns)
      .maybeSingle();

    if (!res.error) {
      const row = res.data as Record<string, unknown> | null;
      return {
        updated_at:
          typeof row?.updated_at === 'string' ? row.updated_at : event.updatedAt,
        revision:
          typeof row?.revision === 'number' && Number.isFinite(row.revision)
            ? row.revision
            : nextRevision,
      };
    }

    const isLast = i === candidates.length - 1;
    if (isLast || !isMissingColumnSchemaError(res.error)) {
      throw new Error(res.error.message);
    }
  }

  return { updated_at: event.updatedAt, revision: nextRevision };
}

/**
 * Soft-deletes a calendar event in Supabase `calendar_events` so other devices
 * observe `deleted_at` and remove it locally, falling back to a hard delete
 * only if the live schema lacks `deleted_at`.
 */
export async function deleteCalendarEventRowFromSupabase(
  client: SupabaseClientInstance,
  eventId: string,
  userId: string,
): Promise<void> {
  const soft = await client
    .from(CALENDAR_EVENTS_TABLE)
    .update({ deleted_at: new Date().toISOString() })
    .eq('user_id', userId)
    .eq('id', eventId);

  if (!soft.error) return;
  if (!isMissingColumnSchemaError(soft.error)) {
    throw new Error(soft.error.message);
  }

  const { error } = await client
    .from(CALENDAR_EVENTS_TABLE)
    .delete()
    .eq('user_id', userId)
    .eq('id', eventId);

  if (error) {
    throw new Error(error.message);
  }
}

/**
 * Fetches all valid user-owned rows from Supabase `calendar_events`.
 */
export function mapRemoteCalendarRows(
  rows: readonly Record<string, unknown>[] | null | undefined,
  fallbackUserId = '',
): RemoteCalendarEventMetadata[] {
  return (rows ?? [])
    .map((row) => mapRemoteCalendarRowToMetadata(row, fallbackUserId))
    .filter((ev) => ev.id.length > 0 && ev.startAt.length > 0);
}
