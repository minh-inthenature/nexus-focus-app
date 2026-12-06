/**
 * Pure, framework-free helpers behind the editorial Home greeting.
 *
 * The greeting cycles English → German → French once after mount and then
 * settles on a lightly randomized resting phrase, so the sequence can be unit
 * tested without mounting React or touching timers.
 */

export type GreetingPeriod = 'morning' | 'afternoon' | 'evening';

export type GreetingLanguage = 'en' | 'de' | 'fr';

export interface GreetingPhrase {
  readonly text: string;
  readonly language: GreetingLanguage;
  readonly isResting: boolean;
}

/** Length of a single phrase hold (~2.5s). */
export const GREETING_PHRASE_DURATION_MS = 2500;

/** Total wall-clock time of the greeting sequence: 4 states × 2.5s. */
export const GREETING_TOTAL_DURATION_MS = GREETING_PHRASE_DURATION_MS * 4;

/** Per-character wave stagger. */
export const GREETING_STAGGER_MS = 28;

/** Outgoing phrase crossfade window. */
export const GREETING_EXIT_DURATION_MS = 260;

export const DEFAULT_GREETING_NAME = 'Minh';

const GREETING_PHRASES: Record<
  GreetingPeriod,
  readonly [english: string, german: string, french: string]
> = {
  morning: ['Good morning', 'Guten Morgen', 'Bonjour'],
  afternoon: ['Good afternoon', 'Guten Tag', 'Bon après-midi'],
  evening: ['Good evening', 'Guten Abend', 'Bonsoir'],
};

const TIME_OF_DAY_GREETINGS: Record<GreetingPeriod, string> = {
  morning: 'Good morning',
  afternoon: 'Good afternoon',
  evening: 'Good evening',
};

/**
 * Resolves the ritual period boundaries used by the greeting copy.
 */
export function getGreetingPeriod(date: Date = new Date()): GreetingPeriod {
  const hour = date.getHours();
  if (hour < 12) return 'morning';
  if (hour < 18) return 'afternoon';
  return 'evening';
}

/**
 * Returns the English / German / French triad for a period.
 */
export function getGreetingPhrases(
  period: GreetingPeriod,
): readonly [string, string, string] {
  return GREETING_PHRASES[period];
}

/**
 * Extracts a friendly first name from a profile display name, falling back to
 * the local workspace owner.
 */
export function getGreetingName(
  displayName?: string | null,
  fallback: string = DEFAULT_GREETING_NAME,
): string {
  const trimmed = displayName?.trim();
  if (!trimmed) return fallback;
  const [first] = trimmed.split(/\s+/);
  return first || fallback;
}

/**
 * Lightly randomizes between `Hi <name>` and `<time-of-day>, <name>` so each
 * fresh open feels handwritten rather than machine-templated.
 */
export function getRestingGreeting(
  period: GreetingPeriod,
  name: string = DEFAULT_GREETING_NAME,
  random: () => number = Math.random,
): string {
  const timeGreeting = TIME_OF_DAY_GREETINGS[period];
  return random() < 0.5 ? `Hi ${name}` : `${timeGreeting}, ${name}`;
}

/**
 * Builds the four-state EN → DE → FR → resting sequence.
 */
export function buildGreetingSequence(
  period: GreetingPeriod,
  name: string = DEFAULT_GREETING_NAME,
  random: () => number = Math.random,
): GreetingPhrase[] {
  const [english, german, french] = GREETING_PHRASES[period];
  return [
    { text: english, language: 'en', isResting: false },
    { text: german, language: 'de', isResting: false },
    { text: french, language: 'fr', isResting: false },
    {
      text: getRestingGreeting(period, name, random),
      language: 'en',
      isResting: true,
    },
  ];
}

function pluralize(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export interface StatusSummaryInput {
  readonly dateLabel: string;
  readonly activeTaskCount: number;
  readonly todayEventCount: number;
  readonly focusedLabel?: string | null;
}

/**
 * Builds the calm single-line status summary shown under the greeting, e.g.
 * `Sunday, December 6 · 2 tasks active · 1 event today · 1h 15m focused`.
 */
export function buildStatusSummary(input: StatusSummaryInput): string {
  const parts: string[] = [
    input.dateLabel,
    `${pluralize(input.activeTaskCount, 'task', 'tasks')} active`,
    `${pluralize(input.todayEventCount, 'event', 'events')} today`,
  ];

  const focused = input.focusedLabel?.trim();
  if (focused && focused !== '0m' && focused !== '0h') {
    parts.push(`${focused} focused`);
  }

  return parts.join(' · ');
}
