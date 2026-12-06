/**
 * Formats a Date into a readable weekday, month, day, and year string
 * for the Home workspace header.
 */
export function formatFullDate(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

/**
 * Formats a Date into the compact editorial date used under the Home greeting
 * (weekday, month, day — no year), e.g. `Sunday, December 6`.
 */
export function formatEditorialDate(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  }).format(date);
}

/**
 * Returns a calm, time-of-day greeting for the personal workspace.
 */
export function getTimeOfDayGreeting(date: Date = new Date()): string {
  const hour = date.getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}
