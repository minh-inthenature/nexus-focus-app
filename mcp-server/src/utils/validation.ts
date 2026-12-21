import { z } from 'zod';

export const DATE_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
export const TIME_HHMM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

export const MAX_NOTE_CONTENT_BYTES = 100_000;
export const MAX_TEXT_FIELD_CHARS = 2_000;
export const MAX_TITLE_CHARS = 240;

export function isValidDateKey(value: string): boolean {
  if (!DATE_KEY_REGEX.test(value)) return false;
  const parts = value.split('-').map(Number);
  const year = parts[0];
  const month = parts[1];
  const day = parts[2];
  if (
    year === undefined ||
    month === undefined ||
    day === undefined ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return false;
  }
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

export const dateKeySchema = z
  .string()
  .regex(DATE_KEY_REGEX, 'Expected YYYY-MM-DD local date.')
  .refine(isValidDateKey, 'Expected a valid calendar date.');

export const uuidSchema = z
  .string()
  .uuid('Expected a valid UUID.');

export const safeTimezoneSchema = z
  .string()
  .min(1)
  .max(80)
  .refine((tz) => {
    try {
      Intl.DateTimeFormat(undefined, { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, 'Invalid IANA timezone identifier.');

export function isValidTimezone(tz: string | undefined): tz is string {
  if (!tz || tz.trim().length === 0) return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function resolveTimezone(
  requested?: string,
  fallback = 'Asia/Ho_Chi_Minh',
): string {
  if (isValidTimezone(requested)) return requested;
  if (isValidTimezone(fallback)) return fallback;
  return 'UTC';
}

export function sanitizeTextSnippet(raw: string, maxChars = 240): string {
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= maxChars) return collapsed;
  return `${collapsed.slice(0, maxChars - 1)}…`;
}

export function formatToolError(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

export function jsonToolResult(payload: unknown) {
  return {
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

export function errorToolResult(message: string) {
  return {
    isError: true,
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify({ error: message }, null, 2),
      },
    ],
  };
}
