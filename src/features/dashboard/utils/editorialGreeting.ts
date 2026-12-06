/**
 * Pure, framework-free helpers behind the editorial Home greeting.
 *
 * The greeting picks 3 shuffled translations from the 6-language time-of-day pool
 * (EN, DE, FR, ES, JA, RU) once after mount and then settles on a lightly
 * randomized resting phrase, so the sequence can be unit tested cleanly.
 */

export type GreetingPeriod = 'morning' | 'afternoon' | 'evening';

export type GreetingLanguage = 'en' | 'de' | 'fr' | 'es' | 'ja' | 'ru';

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

interface GreetingPoolEntry {
  readonly text: string;
  readonly language: GreetingLanguage;
}

const GREETING_PHRASES: Record<GreetingPeriod, readonly GreetingPoolEntry[]> = {
  morning: [
    { text: 'Good morning', language: 'en' },
    { text: 'Guten Morgen', language: 'de' },
    { text: 'Bonjour', language: 'fr' },
    { text: 'Buenos días', language: 'es' },
    { text: 'おはようございます', language: 'ja' },
    { text: 'Доброе утро', language: 'ru' },
  ],
  afternoon: [
    { text: 'Good afternoon', language: 'en' },
    { text: 'Guten Tag', language: 'de' },
    { text: 'Bon après-midi', language: 'fr' },
    { text: 'Buenas tardes', language: 'es' },
    { text: 'こんにちは', language: 'ja' },
    { text: 'Добрый день', language: 'ru' },
  ],
  evening: [
    { text: 'Good evening', language: 'en' },
    { text: 'Guten Abend', language: 'de' },
    { text: 'Bonsoir', language: 'fr' },
    { text: 'Buenas noches', language: 'es' },
    { text: 'こんばんは', language: 'ja' },
    { text: 'Добрый вечер', language: 'ru' },
  ],
};

const TIME_OF_DAY_GREETINGS: Record<GreetingPeriod, string> = {
  morning: 'Good morning',
  afternoon: 'Good afternoon',
  evening: 'Good evening',
};

function capitalizeName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return DEFAULT_GREETING_NAME;
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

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
 * Returns all 6 translated greeting strings for a period.
 */
export function getGreetingPhrases(period: GreetingPeriod): readonly string[] {
  return GREETING_PHRASES[period].map((entry) => entry.text);
}

/**
 * Extracts a capitalized friendly first name from a profile display name,
 * falling back to the local workspace owner (`Minh`).
 */
export function getGreetingName(
  displayName?: string | null,
  fallback: string = DEFAULT_GREETING_NAME,
): string {
  const trimmed = displayName?.trim();
  if (!trimmed) return capitalizeName(fallback);
  const [first] = trimmed.split(/\s+/);
  return first ? capitalizeName(first) : capitalizeName(fallback);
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
  const formattedName = capitalizeName(name);
  const timeGreeting = TIME_OF_DAY_GREETINGS[period];
  return random() < 0.5
    ? `Hi ${formattedName}`
    : `${timeGreeting}, ${formattedName}`;
}

/**
 * Builds a four-state greeting sequence: 3 shuffled phrases from the
 * time-of-day pool (EN, DE, FR, ES, JA, RU) followed by the resting phrase.
 */
export function buildGreetingSequence(
  period: GreetingPeriod,
  name: string = DEFAULT_GREETING_NAME,
  random: () => number = Math.random,
): GreetingPhrase[] {
  const pool = [...GREETING_PHRASES[period]];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    const current = pool[i];
    const swap = pool[j];
    if (current && swap) {
      pool[i] = swap;
      pool[j] = current;
    }
  }

  return [
    ...pool.slice(0, 3).map((entry) => ({
      text: entry.text,
      language: entry.language,
      isResting: false,
    })),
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
