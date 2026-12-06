import { MapPin, Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  CATEGORY_LABELS,
  formatEventTimeRangeLabel,
  formatShortDateLabel,
  getEventDateRange,
} from '@/features/calendar/utils/calendarDateUtils';
import type { CalendarEventRecord } from '@/services';
import { cn } from '@/utils/cn';
import { EditorialSectionHeader } from './EditorialSectionHeader';

const CATEGORY_PILL_CLASS =
  'inline-flex shrink-0 items-center rounded-full border border-border bg-muted px-1.5 py-[1px] text-[10px] font-medium leading-4 text-muted-foreground';

export interface TodayScheduleTimelineProps {
  todayKey: string;
  todayEvents: readonly CalendarEventRecord[];
  /** Next two events after today, shown when today is quiet. */
  nextEvents: readonly CalendarEventRecord[];
  /** Optional: omit on shells without an event composer. */
  onCreateEvent?: () => void;
  /** Mobile shells render non-navigating rows (no calendar route there). */
  linkEvents?: boolean;
  showCalendarLink?: boolean;
  /** Mobile shells have no event composer, so the inline action is hidden. */
  canCreateEvent?: boolean;
}

/**
 * Refined vertical timeline of `calendar_events` for today with muted Sage time
 * markers, plus a compact `Coming up next` preview when today is quiet.
 */
export function TodayScheduleTimeline({
  todayKey,
  todayEvents,
  nextEvents,
  onCreateEvent,
  linkEvents = true,
  showCalendarLink = true,
  canCreateEvent = true,
}: TodayScheduleTimelineProps) {
  const showComingUp = todayEvents.length <= 1 && nextEvents.length > 0;
  const isEmpty = todayEvents.length === 0;
  const canAddEvent = canCreateEvent && Boolean(onCreateEvent);

  return (
    <section aria-label="Today's Schedule" className="space-y-4">
      <EditorialSectionHeader
        title="Today's Schedule"
        hint={
          todayEvents.length > 0
            ? `${todayEvents.length} today`
            : undefined
        }
        actionLabel="Open calendar"
        actionTo={
          showCalendarLink
            ? `/calendar?date=${todayKey}&view=day`
            : undefined
        }
      />

      <div className="rounded-2xl border border-border bg-card px-4 sm:px-5">
        {isEmpty ? (
          <div className="flex items-center justify-between gap-3 py-5">
            <div>
              <p className="text-sm font-medium text-foreground">
                A quiet day
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Nothing on the calendar yet.
              </p>
            </div>
            {canAddEvent ? (
              <button
                type="button"
                onClick={onCreateEvent}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border bg-muted px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground cursor-pointer"
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
                <span>Add event</span>
              </button>
            ) : null}
          </div>
        ) : (
          <ol className="py-1">
            {todayEvents.map((event, index) => {
              const isLast = index === todayEvents.length - 1;
              const href = linkEvents
                ? `/calendar?date=${todayKey}&eventId=${event.id}`
                : null;

              return (
                <li key={`${event.id}-${event.startAt}`} className="flex gap-3">
                  <span className="w-[76px] shrink-0 whitespace-nowrap pt-3.5 text-[10.5px] font-medium tabular-nums text-[#6E9E88] sm:w-[96px] sm:text-[11px]">
                    {formatEventTimeRangeLabel(event)}
                  </span>

                  <div
                    className={cn(
                      'relative min-w-0 flex-1 border-l border-border py-3.5 pl-4 sm:pl-5',
                      isLast && 'pb-3.5',
                    )}
                  >
                    <span
                      className="absolute -left-[3px] top-[20px] h-[5px] w-[5px] rounded-full bg-[#6E9E88]"
                      aria-hidden="true"
                    />

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      {href ? (
                        <Link
                          to={href}
                          className="truncate text-[13.5px] font-medium text-foreground hover:underline"
                        >
                          {event.title}
                        </Link>
                      ) : (
                        <span className="truncate text-[13.5px] font-medium text-foreground">
                          {event.title}
                        </span>
                      )}
                      <span className={CATEGORY_PILL_CLASS}>
                        {CATEGORY_LABELS[event.category]}
                      </span>
                    </div>

                    {event.location ? (
                      <p className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground">
                        <MapPin className="h-2.5 w-2.5" aria-hidden="true" />
                        <span className="truncate">{event.location}</span>
                      </p>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>

      {showComingUp ? (
        <div className="nexus-soft-in rounded-2xl border border-border bg-card px-4 py-3.5 sm:px-5">
          <div className="flex items-center gap-2">
            <span
              className="h-1 w-1 rounded-full bg-[#6E9E88]"
              aria-hidden="true"
            />
            <h3 className="text-[10px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
              Coming up next
            </h3>
          </div>

          <div className="mt-1.5 divide-y divide-border">
            {nextEvents.map((event) => {
              const { startDateKey } = getEventDateRange(event);
              const href = linkEvents
                ? `/calendar?date=${startDateKey}&eventId=${event.id}`
                : null;

              return (
                <div
                  key={`${event.id}-${event.startAt}`}
                  className="flex items-center justify-between gap-3 py-2 first:pt-1 last:pb-0.5"
                >
                  <div className="min-w-0">
                    {href ? (
                      <Link
                        to={href}
                        className="block truncate text-[13px] font-medium text-foreground hover:underline"
                      >
                        {event.title}
                      </Link>
                    ) : (
                      <p className="truncate text-[13px] font-medium text-foreground">
                        {event.title}
                      </p>
                    )}
                    <p className="mt-0.5 text-[10.5px] tabular-nums text-muted-foreground">
                      {formatShortDateLabel(startDateKey)} ·{' '}
                      {formatEventTimeRangeLabel(event)}
                    </p>
                  </div>
                  <span className={CATEGORY_PILL_CLASS}>
                    {CATEGORY_LABELS[event.category]}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </section>
  );
}
