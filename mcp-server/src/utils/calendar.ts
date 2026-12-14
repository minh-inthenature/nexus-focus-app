import type { McpCalendarEvent } from '../types.js';
import { resolveTimezone } from './validation.js';

export type RecurrenceFreq = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
export type WeekdayCode = 'MO' | 'TU' | 'WE' | 'TH' | 'FR' | 'SA' | 'SU';

export interface RruleByDayRule {
  readonly weekday: WeekdayCode;
  readonly nth?: number;
}

export interface ParsedRrule {
  readonly freq: RecurrenceFreq;
  readonly interval: number;
  readonly byDay?: readonly RruleByDayRule[];
  readonly byMonthDay?: readonly number[];
  readonly count?: number;
  readonly untilDateKey?: string;
  readonly untilMs?: number;
}

const WEEKDAY_CODES_SUNDAY_FIRST: readonly WeekdayCode[] = [
  'SU',
  'MO',
  'TU',
  'WE',
  'TH',
  'FR',
  'SA',
];

const WEEKDAY_CODES_MONDAY_FIRST: readonly WeekdayCode[] = [
  'MO',
  'TU',
  'WE',
  'TH',
  'FR',
  'SA',
  'SU',
];

const VALID_FREQS = new Set<RecurrenceFreq>([
  'DAILY',
  'WEEKLY',
  'MONTHLY',
  'YEARLY',
]);

const VALID_WEEKDAYS = new Set<WeekdayCode>([
  'MO',
  'TU',
  'WE',
  'TH',
  'FR',
  'SA',
  'SU',
]);

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_WINDOW_OCCURRENCES = 500;
const MAX_SERIES_ITERATIONS = 5000;

export function isValidDateKey(dateKey: string): boolean {
  if (!DATE_KEY_RE.test(dateKey)) return false;
  const [yStr, mStr, dStr] = dateKey.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const probe = new Date(Date.UTC(y, m - 1, d));
  return (
    probe.getUTCFullYear() === y &&
    probe.getUTCMonth() === m - 1 &&
    probe.getUTCDate() === d
  );
}

export function addDays(dateKey: string, delta: number): string {
  const [y = 1970, m = 1, d = 1] = dateKey.split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + delta));
  return `${String(utc.getUTCFullYear()).padStart(4, '0')}-${String(
    utc.getUTCMonth() + 1,
  ).padStart(2, '0')}-${String(utc.getUTCDate()).padStart(2, '0')}`;
}

export function dateKeyDayDiff(startKey: string, endKey: string): number {
  const [y1 = 1970, m1 = 1, d1 = 1] = startKey.split('-').map(Number);
  const [y2 = 1970, m2 = 1, d2 = 1] = endKey.split('-').map(Number);
  const utc1 = Date.UTC(y1, m1 - 1, d1);
  const utc2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((utc2 - utc1) / 86_400_000);
}

export function getWeekdayIndex(dateKey: string): number {
  const [y = 1970, m = 1, d = 1] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function dateKeyToWeekdayCode(dateKey: string): WeekdayCode {
  return WEEKDAY_CODES_SUNDAY_FIRST[getWeekdayIndex(dateKey)] ?? 'MO';
}

export interface ZonedDateParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

export function getZonedParts(date: Date, timeZone: string): ZonedDateParts {
  const tz = resolveTimezone(timeZone);
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes): number => {
    const val = parts.find((p) => p.type === type)?.value;
    return val ? Number.parseInt(val, 10) : 0;
  };
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour') === 24 ? 0 : get('hour'),
    minute: get('minute'),
    second: get('second'),
  };
}

export function formatDateKeyInTimezone(date: Date, timeZone: string): string {
  const p = getZonedParts(date, timeZone);
  return `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

export function getTodayDateKey(timeZone = 'Asia/Ho_Chi_Minh'): string {
  return formatDateKeyInTimezone(new Date(), timeZone);
}

export function zonedDateTimeToUtcMs(
  dateKey: string,
  hour: number,
  minute: number,
  second: number,
  timeZone: string,
): number {
  const tz = resolveTimezone(timeZone);
  const [y = 1970, m = 1, d = 1] = dateKey.split('-').map(Number);
  const utcGuess = Date.UTC(y, m - 1, d, hour, minute, second, 0);
  const actual = getZonedParts(new Date(utcGuess), tz);
  const actualAsUtc = Date.UTC(
    actual.year,
    actual.month - 1,
    actual.day,
    actual.hour,
    actual.minute,
    actual.second,
    0,
  );
  const offsetMs = actualAsUtc - utcGuess;
  const refined = utcGuess - offsetMs;

  // One more pass handles DST transition boundaries cleanly
  const check = getZonedParts(new Date(refined), tz);
  const checkAsUtc = Date.UTC(
    check.year,
    check.month - 1,
    check.day,
    check.hour,
    check.minute,
    check.second,
    0,
  );
  return refined - (checkAsUtc - utcGuess);
}

export function formatTimeInTimezone(iso: string, timeZone: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '09:00';
  const parts = getZonedParts(d, timeZone);
  return `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
}

export function formatEventTimeRangeLabel(
  event: Pick<McpCalendarEvent, 'allDay' | 'startAt' | 'endAt' | 'timezone'>,
  fallbackTimezone = 'Asia/Ho_Chi_Minh',
): string {
  if (event.allDay) {
    const startKey = event.startAt.slice(0, 10);
    const endKey = event.endAt.slice(0, 10);
    return startKey === endKey ? 'All day' : `All day (${startKey} → ${endKey})`;
  }
  const tz = resolveTimezone(event.timezone, fallbackTimezone);
  return `${formatTimeInTimezone(event.startAt, tz)} – ${formatTimeInTimezone(event.endAt, tz)}`;
}

export function getEventDateRange(
  event: Pick<McpCalendarEvent, 'allDay' | 'startAt' | 'endAt' | 'timezone'>,
  fallbackTimezone = 'Asia/Ho_Chi_Minh',
): { startDateKey: string; endDateKey: string } {
  if (event.allDay) {
    return {
      startDateKey: event.startAt.slice(0, 10),
      endDateKey: event.endAt.slice(0, 10),
    };
  }
  const tz = resolveTimezone(event.timezone, fallbackTimezone);
  const startDate = new Date(event.startAt);
  const endDate = new Date(event.endAt);
  const startKey = formatDateKeyInTimezone(startDate, tz);
  let endKey = formatDateKeyInTimezone(endDate, tz);
  const endParts = getZonedParts(endDate, tz);
  if (
    endKey > startKey &&
    endParts.hour === 0 &&
    endParts.minute === 0 &&
    endParts.second === 0
  ) {
    endKey = addDays(endKey, -1);
  }
  return { startDateKey: startKey, endDateKey: endKey };
}

export function eventOccursOnDate(
  event: Pick<McpCalendarEvent, 'allDay' | 'startAt' | 'endAt' | 'timezone'>,
  dateKey: string,
  fallbackTimezone = 'Asia/Ho_Chi_Minh',
): boolean {
  if (event.allDay) {
    const startKey = event.startAt.slice(0, 10);
    const endKey = event.endAt.slice(0, 10);
    return startKey <= dateKey && dateKey <= endKey;
  }

  const tz = resolveTimezone(event.timezone, fallbackTimezone);
  const dayStartMs = zonedDateTimeToUtcMs(dateKey, 0, 0, 0, tz);
  const nextDateKey = addDays(dateKey, 1);
  const dayEndMs = zonedDateTimeToUtcMs(nextDateKey, 0, 0, 0, tz);
  const startMs = Date.parse(event.startAt);
  const endMs = Date.parse(event.endAt);

  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return false;
  if (startMs === endMs) {
    return startMs >= dayStartMs && startMs < dayEndMs;
  }
  return startMs < dayEndMs && endMs > dayStartMs;
}

export function validateEventRange(startAt: string, endAt: string): string | null {
  const startMs = Date.parse(startAt);
  const endMs = Date.parse(endAt);
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
    return 'Please provide valid ISO-8601 startAt and endAt timestamps.';
  }
  if (endMs < startMs) {
    return 'Event endAt cannot be earlier than startAt.';
  }
  return null;
}

function parseUntilToken(
  raw: string,
  timeZone: string,
): { untilDateKey?: string; untilMs?: number } {
  const trimmed = raw.trim();
  const dateOnly = trimmed.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (dateOnly) {
    const key = `${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}`;
    if (isValidDateKey(key)) {
      return {
        untilDateKey: key,
        untilMs: zonedDateTimeToUtcMs(key, 23, 59, 59, timeZone) + 999,
      };
    }
    return {};
  }

  const dtMatch = trimmed.match(
    /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/i,
  );
  if (!dtMatch) return {};
  const y = Number(dtMatch[1]);
  const m = Number(dtMatch[2]);
  const d = Number(dtMatch[3]);
  const hh = Number(dtMatch[4]);
  const mm = Number(dtMatch[5]);
  const ss = Number(dtMatch[6]);
  const isUtc = Boolean(dtMatch[7]);

  if (isUtc) {
    const instant = new Date(Date.UTC(y, m - 1, d, hh, mm, ss, 999));
    if (Number.isNaN(instant.getTime())) return {};
    return {
      untilDateKey: formatDateKeyInTimezone(instant, timeZone),
      untilMs: instant.getTime(),
    };
  }

  const dateKey = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const untilMs = zonedDateTimeToUtcMs(dateKey, hh, mm, ss, timeZone) + 999;
  return { untilDateKey: dateKey, untilMs };
}

export function parseRrule(
  rrule: string,
  timeZone = 'Asia/Ho_Chi_Minh',
): ParsedRrule | null {
  const normalized = rrule.trim().replace(/^RRULE:/i, '');
  if (!normalized) return null;

  let freq: RecurrenceFreq | null = null;
  let interval = 1;
  let byDay: RruleByDayRule[] | undefined;
  let byMonthDay: number[] | undefined;
  let count: number | undefined;
  let untilDateKey: string | undefined;
  let untilMs: number | undefined;

  for (const part of normalized.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim().toUpperCase();
    const val = part.slice(eqIdx + 1).trim();
    if (!val) continue;

    switch (key) {
      case 'FREQ': {
        const upper = val.toUpperCase() as RecurrenceFreq;
        if (VALID_FREQS.has(upper)) freq = upper;
        break;
      }
      case 'INTERVAL': {
        const parsed = Number.parseInt(val, 10);
        if (Number.isFinite(parsed) && parsed >= 1) interval = parsed;
        break;
      }
      case 'BYDAY': {
        const entries: RruleByDayRule[] = [];
        for (const token of val.split(',')) {
          const m = token
            .trim()
            .toUpperCase()
            .match(/^([+-]?\d+)?(MO|TU|WE|TH|FR|SA|SU)$/);
          if (m && VALID_WEEKDAYS.has(m[2] as WeekdayCode)) {
            const nth = m[1] ? Number.parseInt(m[1], 10) : undefined;
            entries.push({
              weekday: m[2] as WeekdayCode,
              ...(nth !== undefined && Number.isFinite(nth) ? { nth } : {}),
            });
          }
        }
        if (entries.length > 0) byDay = entries;
        break;
      }
      case 'BYMONTHDAY': {
        const nums = val
          .split(',')
          .map((t) => Number.parseInt(t.trim(), 10))
          .filter((n) => Number.isFinite(n) && n !== 0 && n >= -31 && n <= 31);
        if (nums.length > 0) byMonthDay = nums;
        break;
      }
      case 'COUNT': {
        const parsed = Number.parseInt(val, 10);
        if (Number.isFinite(parsed) && parsed >= 1) count = parsed;
        break;
      }
      case 'UNTIL': {
        const parsedUntil = parseUntilToken(val, timeZone);
        untilDateKey = parsedUntil.untilDateKey;
        untilMs = parsedUntil.untilMs;
        break;
      }
      default:
        break;
    }
  }

  if (!freq) return null;

  return {
    freq,
    interval,
    ...(byDay ? { byDay } : {}),
    ...(byMonthDay ? { byMonthDay } : {}),
    ...(count !== undefined ? { count } : {}),
    ...(untilDateKey ? { untilDateKey } : {}),
    ...(untilMs !== undefined ? { untilMs } : {}),
  };
}

function getMondayKey(dateKey: string): string {
  const day = getWeekdayIndex(dateKey);
  const diffToMon = day === 0 ? -6 : 1 - day;
  return addDays(dateKey, diffToMon);
}

function resolveMonthCandidates(
  year: number,
  monthZeroBased: number,
  parsed: ParsedRrule,
  defaultDay: number,
): string[] {
  const daysInMonth = new Date(Date.UTC(year, monthZeroBased + 1, 0)).getUTCDate();
  const monthPrefix = `${String(year).padStart(4, '0')}-${String(monthZeroBased + 1).padStart(2, '0')}`;

  if (parsed.byDay && parsed.byDay.length > 0) {
    const results = new Set<string>();
    for (const rule of parsed.byDay) {
      const matchingDays: number[] = [];
      for (let d = 1; d <= daysInMonth; d += 1) {
        const key = `${monthPrefix}-${String(d).padStart(2, '0')}`;
        if (dateKeyToWeekdayCode(key) === rule.weekday) {
          matchingDays.push(d);
        }
      }
      if (rule.nth === undefined) {
        for (const d of matchingDays) {
          results.add(`${monthPrefix}-${String(d).padStart(2, '0')}`);
        }
      } else if (rule.nth > 0) {
        const chosen = matchingDays[rule.nth - 1];
        if (chosen !== undefined) {
          results.add(`${monthPrefix}-${String(chosen).padStart(2, '0')}`);
        }
      } else if (rule.nth < 0) {
        const chosen = matchingDays[matchingDays.length + rule.nth];
        if (chosen !== undefined) {
          results.add(`${monthPrefix}-${String(chosen).padStart(2, '0')}`);
        }
      }
    }
    return Array.from(results).sort();
  }

  const targetDays =
    parsed.byMonthDay && parsed.byMonthDay.length > 0
      ? parsed.byMonthDay
      : [defaultDay];
  const resolved = new Set<string>();
  for (const rawDay of targetDays) {
    const dayNum = rawDay > 0 ? rawDay : daysInMonth + 1 + rawDay;
    if (dayNum >= 1 && dayNum <= daysInMonth) {
      resolved.add(`${monthPrefix}-${String(dayNum).padStart(2, '0')}`);
    }
  }
  return Array.from(resolved).sort();
}

export function expandRecurringEventForWindow(
  event: McpCalendarEvent,
  windowStartKey: string,
  windowEndKey: string,
  fallbackTimezone = 'Asia/Ho_Chi_Minh',
): McpCalendarEvent[] {
  if (!event.rrule) {
    return [event];
  }

  const tz = resolveTimezone(event.timezone, fallbackTimezone);
  const parsed = parseRrule(event.rrule, tz);
  if (!parsed) {
    return [event];
  }

  const { startDateKey: seriesStartKey, endDateKey: seriesEndKey } =
    getEventDateRange(event, tz);
  const spanDays = Math.max(0, dateKeyDayDiff(seriesStartKey, seriesEndKey));
  const exdateSet = new Set(event.exdates ?? []);

  const rawStartMs = Date.parse(event.startAt);
  const rawEndMs = Date.parse(event.endAt);
  const startParts = getZonedParts(
    new Date(Number.isNaN(rawStartMs) ? Date.now() : rawStartMs),
    tz,
  );
  const durationMs =
    !Number.isNaN(rawStartMs) && !Number.isNaN(rawEndMs)
      ? Math.max(0, rawEndMs - rawStartMs)
      : 60 * 60 * 1000;

  const effectiveMaxKey =
    parsed.untilDateKey && parsed.untilDateKey < windowEndKey
      ? parsed.untilDateKey
      : windowEndKey;

  if (effectiveMaxKey < seriesStartKey) {
    return [];
  }

  const expanded: McpCalendarEvent[] = [];
  let emittedRuleCount = 0;
  let iterations = 0;

  const tryEmit = (occStartKey: string): 'stop' | 'continue' => {
    if (occStartKey < seriesStartKey) return 'continue';
    if (occStartKey > effectiveMaxKey) return 'stop';

    if (parsed.untilMs !== undefined && !event.allDay) {
      const occStartMs = zonedDateTimeToUtcMs(
        occStartKey,
        startParts.hour,
        startParts.minute,
        startParts.second,
        tz,
      );
      if (occStartMs > parsed.untilMs) {
        return 'stop';
      }
    }

    emittedRuleCount += 1;
    if (parsed.count !== undefined && emittedRuleCount > parsed.count) {
      return 'stop';
    }

    if (!exdateSet.has(occStartKey)) {
      const occEndKey =
        spanDays > 0 ? addDays(occStartKey, spanDays) : occStartKey;
      if (occEndKey >= windowStartKey && occStartKey <= windowEndKey) {
        if (event.allDay) {
          expanded.push({
            ...event,
            startAt: `${occStartKey}T00:00:00.000Z`,
            endAt: `${occEndKey}T23:59:59.999Z`,
          });
        } else {
          const occStartMs = zonedDateTimeToUtcMs(
            occStartKey,
            startParts.hour,
            startParts.minute,
            startParts.second,
            tz,
          );
          expanded.push({
            ...event,
            startAt: new Date(occStartMs).toISOString(),
            endAt: new Date(occStartMs + durationMs).toISOString(),
          });
        }

        if (expanded.length >= MAX_WINDOW_OCCURRENCES) {
          return 'stop';
        }
      }
    }

    return 'continue';
  };

  const windowEarliestRelevant = addDays(windowStartKey, -spanDays);

  if (parsed.freq === 'DAILY') {
    let step = 0;
    if (parsed.count === undefined && windowEarliestRelevant > seriesStartKey) {
      const diff = dateKeyDayDiff(seriesStartKey, windowEarliestRelevant);
      step = Math.max(0, Math.floor(diff / parsed.interval) * parsed.interval);
    }

    while (iterations < MAX_SERIES_ITERATIONS) {
      iterations += 1;
      const candidate = addDays(seriesStartKey, step);
      if (tryEmit(candidate) === 'stop') break;
      step += parsed.interval;
    }
  } else if (parsed.freq === 'WEEKLY') {
    const startMonday = getMondayKey(seriesStartKey);
    const targetDays =
      parsed.byDay && parsed.byDay.length > 0
        ? WEEKDAY_CODES_MONDAY_FIRST.filter((code) =>
            parsed.byDay!.some((d) => d.weekday === code),
          )
        : [dateKeyToWeekdayCode(seriesStartKey)];

    let weekIdx = 0;
    if (parsed.count === undefined && windowEarliestRelevant > startMonday) {
      const dayDiff = dateKeyDayDiff(startMonday, windowEarliestRelevant);
      const weekDiff = Math.floor(dayDiff / 7);
      weekIdx = Math.max(
        0,
        Math.floor(weekDiff / parsed.interval) * parsed.interval,
      );
    }

    outerWeekly: while (iterations < MAX_SERIES_ITERATIONS) {
      iterations += 1;
      const weekMonday = addDays(startMonday, weekIdx * 7);
      if (weekMonday > effectiveMaxKey) break;

      for (const code of targetDays) {
        const offset = WEEKDAY_CODES_MONDAY_FIRST.indexOf(code);
        const candidate = addDays(weekMonday, offset);
        if (tryEmit(candidate) === 'stop') break outerWeekly;
      }

      weekIdx += parsed.interval;
    }
  } else if (parsed.freq === 'MONTHLY') {
    const [startY = 2026, startM = 1, startD = 1] = seriesStartKey
      .split('-')
      .map(Number);
    const baseTotalMonths = startY * 12 + (startM - 1);

    let monthStep = 0;
    if (parsed.count === undefined && windowEarliestRelevant > seriesStartKey) {
      const [winY = startY, winM = startM] = windowEarliestRelevant
        .split('-')
        .map(Number);
      const winTotalMonths = winY * 12 + (winM - 1);
      const monthDiff = Math.max(0, winTotalMonths - baseTotalMonths);
      monthStep = Math.floor(monthDiff / parsed.interval) * parsed.interval;
    }

    outerMonthly: while (iterations < MAX_SERIES_ITERATIONS) {
      iterations += 1;
      const total = baseTotalMonths + monthStep;
      const y = Math.floor(total / 12);
      const m0 = total % 12;
      const firstOfMonth = `${String(y).padStart(4, '0')}-${String(m0 + 1).padStart(2, '0')}-01`;
      if (firstOfMonth > effectiveMaxKey) break;

      const candidates = resolveMonthCandidates(y, m0, parsed, startD);
      for (const candidate of candidates) {
        if (tryEmit(candidate) === 'stop') break outerMonthly;
      }

      monthStep += parsed.interval;
    }
  } else if (parsed.freq === 'YEARLY') {
    const [startY = 2026, startM = 1, startD = 1] = seriesStartKey
      .split('-')
      .map(Number);

    let yearStep = 0;
    if (parsed.count === undefined && windowEarliestRelevant > seriesStartKey) {
      const winY = Number(windowEarliestRelevant.slice(0, 4));
      const yearDiff = Math.max(0, winY - startY);
      yearStep = Math.floor(yearDiff / parsed.interval) * parsed.interval;
    }

    while (iterations < MAX_SERIES_ITERATIONS) {
      iterations += 1;
      const y = startY + yearStep;
      const candidate = `${String(y).padStart(4, '0')}-${String(startM).padStart(2, '0')}-${String(startD).padStart(2, '0')}`;
      if (candidate > effectiveMaxKey) break;
      if (isValidDateKey(candidate)) {
        if (tryEmit(candidate) === 'stop') break;
      }
      yearStep += parsed.interval;
    }
  }

  return expanded;
}

export function expandRecurringEventsForWindow(
  events: readonly McpCalendarEvent[],
  windowStartKey: string,
  windowEndKey: string,
  fallbackTimezone = 'Asia/Ho_Chi_Minh',
): McpCalendarEvent[] {
  const result: McpCalendarEvent[] = [];
  for (const ev of events) {
    if (!ev.rrule) {
      result.push(ev);
    } else {
      result.push(
        ...expandRecurringEventForWindow(
          ev,
          windowStartKey,
          windowEndKey,
          fallbackTimezone,
        ),
      );
    }
  }
  return result.sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
}

function formatMinutesHHMM(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(1440, totalMinutes));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function computeFreeSlotsForDay(
  events: readonly McpCalendarEvent[],
  dateKey: string,
  fallbackTimezone = 'Asia/Ho_Chi_Minh',
): string[] {
  const tz = resolveTimezone(fallbackTimezone);
  const dayStartMs = zonedDateTimeToUtcMs(dateKey, 0, 0, 0, tz);
  const windowStartMin = 8 * 60;
  const windowEndMin = 22 * 60;

  const busy: Array<{ start: number; end: number }> = [];
  for (const ev of events) {
    if (ev.allDay || !eventOccursOnDate(ev, dateKey, tz)) continue;
    const s = Math.round((Date.parse(ev.startAt) - dayStartMs) / 60_000);
    const e = Math.round((Date.parse(ev.endAt) - dayStartMs) / 60_000);
    const clampedStart = Math.max(windowStartMin, s);
    const clampedEnd = Math.min(windowEndMin, e);
    if (clampedEnd > clampedStart) {
      busy.push({ start: clampedStart, end: clampedEnd });
    }
  }

  busy.sort((a, b) => a.start - b.start);

  const free: string[] = [];
  let cursor = windowStartMin;
  for (const block of busy) {
    if (block.start - cursor >= 30) {
      free.push(`${formatMinutesHHMM(cursor)}-${formatMinutesHHMM(block.start)}`);
    }
    cursor = Math.max(cursor, block.end);
  }
  if (windowEndMin - cursor >= 30) {
    free.push(`${formatMinutesHHMM(cursor)}-${formatMinutesHHMM(windowEndMin)}`);
  }
  return free;
}
