import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildGreetingSequence,
  getGreetingPeriod,
  GREETING_EXIT_DURATION_MS,
  GREETING_PHRASE_DURATION_MS,
  GREETING_STAGGER_MS,
  type GreetingPhrase,
} from '@/features/dashboard/utils/editorialGreeting';
import { cn } from '@/utils/cn';

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Tracks the user's reduced-motion preference so the greeting can settle on its
 * resting phrase without playing the wave choreography.
 */
function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(prefersReducedMotion);

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return undefined;
    }

    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handleChange = (event: MediaQueryListEvent) => setReduced(event.matches);
    setReduced(query.matches);
    query.addEventListener('change', handleChange);
    return () => query.removeEventListener('change', handleChange);
  }, []);

  return reduced;
}

interface WaveTextProps {
  text: string;
  animate: boolean;
  staggerMs: number;
}

const COMPLEX_SCRIPT_RE = /[\u0600-\u06FF\u0900-\u097F\u0E00-\u0E7F]/;

/**
 * Splits a phrase into words → characters so wrapping still happens between
 * words while every character receives its own staggered wave delay.
 * Complex scripts (Arabic, Devanagari, Thai) animate by whole words so
 * connected letters and combining marks are never broken.
 */
function WaveText({ text, animate, staggerMs }: WaveTextProps) {
  if (!animate) return <>{text}</>;

  const words = text.split(/\s+/).filter(Boolean);

  if (COMPLEX_SCRIPT_RE.test(text)) {
    return (
      <>
        {words.map((word, wordIndex) => (
          <Fragment key={`word-${wordIndex}`}>
            <span
              className="inline-block whitespace-nowrap nexus-greeting-char"
              style={{ animationDelay: `${wordIndex * staggerMs * 2}ms` }}
            >
              {word}
            </span>
            {wordIndex < words.length - 1 ? ' ' : null}
          </Fragment>
        ))}
      </>
    );
  }

  let characterCursor = 0;

  return (
    <>
      {words.map((word, wordIndex) => {
        const characters = Array.from(word);
        return (
          <Fragment key={`word-${wordIndex}`}>
            <span className="inline-block whitespace-nowrap">
              {characters.map((character, characterIndex) => {
                const delayMs = characterCursor * staggerMs;
                characterCursor += 1;
                return (
                  <span
                    key={`char-${wordIndex}-${characterIndex}`}
                    className="nexus-greeting-char"
                    style={{ animationDelay: `${delayMs}ms` }}
                  >
                    {character}
                  </span>
                );
              })}
            </span>
            {wordIndex < words.length - 1 ? ' ' : null}
          </Fragment>
        );
      })}
    </>
  );
}

export interface EditorialGreetingProps {
  /** Clock captured once by the page so the period matches the dashboard day. */
  now: Date;
  name: string;
  /** Quiet metadata line rendered directly beneath the greeting. */
  summary: string;
  className?: string;
  headingClassName?: string;
}

/**
 * Editorial Home hero greeting: cycles English → German → French once over
 * ~10 seconds, settles on a randomized resting phrase, and then stops all
 * timers. The heading reserves its final layout up front so nothing shifts.
 */
export function EditorialGreeting({
  now,
  name,
  summary,
  className,
  headingClassName,
}: EditorialGreetingProps) {
  const greetingPeriod = getGreetingPeriod(now);
  const sequence = useMemo<readonly GreetingPhrase[]>(
    () => buildGreetingSequence(greetingPeriod, name),
    [greetingPeriod, name],
  );
  const reducedMotion = usePrefersReducedMotion();
  const lastIndex = Math.max(0, sequence.length - 1);
  const [step, setStep] = useState<number>(() =>
    prefersReducedMotion() ? lastIndex : 0,
  );

  const phrase: GreetingPhrase = sequence[Math.min(step, lastIndex)] ?? {
    text: name,
    language: 'en',
    isResting: true,
  };

  // Split the quiet summary on its separators so it wraps between statements
  // instead of splitting a count from its unit on narrow screens.
  const summarySegments = useMemo(
    () => summary.split(' · ').filter((segment) => segment.length > 0),
    [summary],
  );

  // Cycle the sequence once, then stop scheduling timeouts entirely.
  useEffect(() => {
    if (reducedMotion) {
      setStep(lastIndex);
      return undefined;
    }

    let timerId: number | undefined;
    let index = 0;

    const advance = () => {
      index += 1;
      if (index >= sequence.length) {
        // Resting phrase reached: no further timers, zero background work.
        return;
      }
      setStep(index);
      timerId = window.setTimeout(advance, GREETING_PHRASE_DURATION_MS);
    };

    timerId = window.setTimeout(advance, GREETING_PHRASE_DURATION_MS);

    return () => {
      if (timerId !== undefined) {
        window.clearTimeout(timerId);
      }
    };
  }, [sequence, reducedMotion, lastIndex]);

  // Keep the previous phrase on screen for a soft crossfade while the new
  // phrase waves in. The timer is always cleaned up.
  const [outgoing, setOutgoing] = useState<{ text: string; step: number } | null>(
    null,
  );
  const previousPhraseRef = useRef({ step, text: phrase.text });

  useEffect(() => {
    const previous = previousPhraseRef.current;
    if (previous.step === step) return undefined;

    previousPhraseRef.current = { step, text: phrase.text };
    if (reducedMotion) {
      setOutgoing(null);
      return undefined;
    }

    setOutgoing(previous);
    const timerId = window.setTimeout(
      () => setOutgoing(null),
      GREETING_EXIT_DURATION_MS,
    );
    return () => window.clearTimeout(timerId);
  }, [step, phrase.text, reducedMotion]);

  return (
    <div className={cn('min-w-0', className)}>
      <h1
        dir="auto"
        aria-label={phrase.text}
        data-testid="editorial-greeting"
        className={cn(
          'font-editorial text-3xl font-normal tracking-tight leading-[1.15] text-foreground [.forest_&]:text-[#F0F4F2] sm:text-4xl lg:text-[42px]',
          headingClassName,
        )}
      >
        <span className="relative block min-h-[3.5rem] h-auto">
          {outgoing ? (
            <span
              aria-hidden="true"
              className="nexus-greeting-outgoing pointer-events-none absolute inset-x-0 top-0 block select-none"
            >
              {outgoing.text}
            </span>
          ) : null}

          <span key={step} aria-hidden="true" className="relative block">
            <WaveText
              text={phrase.text}
              animate={!reducedMotion}
              staggerMs={GREETING_STAGGER_MS}
            />
          </span>
        </span>
      </h1>

      <p className="mt-2.5 flex flex-wrap items-baseline gap-x-3 text-[13px] leading-relaxed text-muted-foreground sm:gap-x-0 md:text-sm">
        {summarySegments.map((segment, index) => (
          <span key={`${segment}-${index}`} className="whitespace-nowrap">
            {segment}
            {index < summarySegments.length - 1 ? (
              <span
                aria-hidden="true"
                className="mx-1.5 hidden text-subtle-foreground sm:inline"
              >
                ·
              </span>
            ) : null}
          </span>
        ))}
      </p>
    </div>
  );
}
