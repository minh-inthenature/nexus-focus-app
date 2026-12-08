/**
 * Pure, framework-free helpers behind the editorial Home greeting.
 *
 * The greeting picks 3 shuffled translations from the 6-language time-of-day pool
 * (EN, DE, FR, ES, JA, RU) once after mount and then settles on a lightly
 * randomized resting phrase, so the sequence can be unit tested cleanly.
 */

export type GreetingPeriod = 'morning' | 'afternoon' | 'evening';

export type GreetingLanguage =
  | 'en'
  | 'de'
  | 'fr'
  | 'es'
  | 'ja'
  | 'ru'
  | 'it'
  | 'vi'
  | 'ko'
  | 'zh'
  | 'pt'
  | 'sv'
  | 'nl'
  | 'el'
  | 'tr'
  | 'pl'
  | 'nb'
  | 'fi'
  | 'id'
  | 'th'
  | 'ar'
  | 'hi';

export interface GreetingPhrase {
  readonly text: string;
  readonly language: GreetingLanguage;
  readonly isResting: boolean;
}

/** Length of a single phrase hold (~2.1s). */
export const GREETING_PHRASE_DURATION_MS = 2100;

/** Total rotation time across the 5 shuffled intro phrases (~10.5s). */
export const GREETING_TOTAL_DURATION_MS = GREETING_PHRASE_DURATION_MS * 5;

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
    { text: 'Buongiorno', language: 'it' },
    { text: 'Chào buổi sáng', language: 'vi' },
    { text: '좋은 아침이에요', language: 'ko' },
    { text: '早上好', language: 'zh' },
    { text: 'Bom dia', language: 'pt' },
    { text: 'God morgon', language: 'sv' },
    { text: 'Goedemorgen', language: 'nl' },
    { text: 'Καλημέρα', language: 'el' },
    { text: 'Günaydın', language: 'tr' },
    { text: 'Dzień dobry', language: 'pl' },
    { text: 'God morgen', language: 'nb' },
    { text: 'Hyvää huomenta', language: 'fi' },
    { text: 'Selamat pagi', language: 'id' },
    { text: 'สวัสดีตอนเช้า', language: 'th' },
    { text: 'صباح الخير', language: 'ar' },
    { text: 'सुप्रभात', language: 'hi' },
  ],
  afternoon: [
    { text: 'Good afternoon', language: 'en' },
    { text: 'Guten Tag', language: 'de' },
    { text: 'Bon après-midi', language: 'fr' },
    { text: 'Buenas tardes', language: 'es' },
    { text: 'こんにちは', language: 'ja' },
    { text: 'Добрый день', language: 'ru' },
    { text: 'Buon pomeriggio', language: 'it' },
    { text: 'Chào buổi chiều', language: 'vi' },
    { text: '안녕하세요', language: 'ko' },
    { text: '下午好', language: 'zh' },
    { text: 'Boa tarde', language: 'pt' },
    { text: 'God eftermiddag', language: 'sv' },
    { text: 'Goedemiddag', language: 'nl' },
    { text: 'Καλό απόγευμα', language: 'el' },
    { text: 'İyi günler', language: 'tr' },
    { text: 'Miłego popołudnia', language: 'pl' },
    { text: 'God ettermiddag', language: 'nb' },
    { text: 'Hyvää iltapäivää', language: 'fi' },
    { text: 'Selamat siang', language: 'id' },
    { text: 'สวัสดีตอนบ่าย', language: 'th' },
    { text: 'نهارك سعيد', language: 'ar' },
    { text: 'शुभ दोपहर', language: 'hi' },
  ],
  evening: [
    { text: 'Good evening', language: 'en' },
    { text: 'Guten Abend', language: 'de' },
    { text: 'Bonsoir', language: 'fr' },
    { text: 'Buenas noches', language: 'es' },
    { text: 'こんばんは', language: 'ja' },
    { text: 'Добрый вечер', language: 'ru' },
    { text: 'Buonasera', language: 'it' },
    { text: 'Chào buổi tối', language: 'vi' },
    { text: '좋은 저녁이에요', language: 'ko' },
    { text: '晚上好', language: 'zh' },
    { text: 'Boa noite', language: 'pt' },
    { text: 'God kväll', language: 'sv' },
    { text: 'Goedenavond', language: 'nl' },
    { text: 'Καλησπέρα', language: 'el' },
    { text: 'İyi akşamlar', language: 'tr' },
    { text: 'Dobry wieczór', language: 'pl' },
    { text: 'God kveld', language: 'nb' },
    { text: 'Hyvää iltaa', language: 'fi' },
    { text: 'Selamat malam', language: 'id' },
    { text: 'สวัสดีตอนเย็น', language: 'th' },
    { text: 'مساء الخير', language: 'ar' },
    { text: 'शुभ संध्या', language: 'hi' },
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
    ...pool.slice(0, 5).map((entry) => ({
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
