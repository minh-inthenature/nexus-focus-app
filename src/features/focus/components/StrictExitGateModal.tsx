import { useEffect, useRef, useState } from 'react';
import { Lock, ShieldAlert, X } from 'lucide-react';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { cn } from '@/utils/cn';

const HOLD_DURATION_MS = 3000;
const CONFIRM_PHRASE = 'END SESSION';

export interface StrictExitGateModalProps {
  open: boolean;
  onCancel: () => void;
  onConfirmExit: () => void;
}

/**
 * Deliberate friction dialog shown when Strict Lock-In is enabled and the user
 * attempts to exit or reset an active Focus session early.
 * Supports either pressing & holding for 3 seconds OR typing `END SESSION`.
 */
export function StrictExitGateModal({
  open,
  onCancel,
  onConfirmExit,
}: StrictExitGateModalProps) {
  const isMobile = useMediaQuery('(max-width: 639px)');
  const [holdProgress, setHoldProgress] = useState(0);
  const [holding, setHolding] = useState(false);
  const [phrase, setPhrase] = useState('');
  const rafRef = useRef<number | null>(null);
  const holdStartRef = useRef<number | null>(null);

  const stopHold = () => {
    setHolding(false);
    holdStartRef.current = null;
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setHoldProgress(0);
  };

  useEffect(() => {
    if (!open) {
      stopHold();
      setPhrase('');
    }
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [open]);

  useEffect(() => {
    if (!holding) return;
    holdStartRef.current = performance.now();

    const tick = (now: number) => {
      if (holdStartRef.current === null) return;
      const elapsed = now - holdStartRef.current;
      const pct = Math.min(100, (elapsed / HOLD_DURATION_MS) * 100);
      setHoldProgress(pct);
      if (elapsed >= HOLD_DURATION_MS) {
        stopHold();
        onConfirmExit();
        return;
      }
      rafRef.current = window.requestAnimationFrame(tick);
    };

    rafRef.current = window.requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [holding, onConfirmExit]);

  if (!open) return null;

  const phraseMatches = phrase.trim().toUpperCase() === CONFIRM_PHRASE;
  const remainingSecs = Math.max(
    0,
    Math.ceil(((100 - holdProgress) / 100) * (HOLD_DURATION_MS / 1000)),
  );

  return (
    <div
      className={cn(
        'fixed inset-0 z-50 flex',
        isMobile ? 'items-end justify-center' : 'items-center justify-center p-4',
      )}
      role="dialog"
      aria-modal="true"
      aria-label="Strict Lock-In exit confirmation"
      data-testid="strict-exit-gate-modal"
    >
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-black/75 backdrop-blur-[2px]"
        onClick={onCancel}
      />
      <div
        className={cn(
          'relative w-full space-y-5 border border-[#D4846A]/45 bg-[#151C19] p-5 shadow-2xl',
          isMobile
            ? 'rounded-t-2xl pb-[max(1.25rem,env(safe-area-inset-bottom))]'
            : 'max-w-sm rounded-2xl',
        )}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#D4846A]/35 bg-[#D4846A]/15 text-[#D4846A]">
              <ShieldAlert className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[#E4E8E6]">
                Strict Lock-In Active
              </h2>
              <p className="mt-0.5 text-xs leading-relaxed text-[#7E8B85]">
                Pause before breaking your flow. Hold the button for 3 seconds or type{' '}
                <span className="font-semibold text-[#D4846A]">{CONFIRM_PHRASE}</span>.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[#7E8B85] transition-colors hover:text-[#E4E8E6] cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Option 1: Press & Hold for 3 seconds */}
        <button
          type="button"
          onPointerDown={() => setHolding(true)}
          onPointerUp={stopHold}
          onPointerLeave={stopHold}
          onPointerCancel={stopHold}
          data-testid="strict-exit-hold-button"
          className="relative w-full overflow-hidden rounded-full border border-[#D4846A]/50 bg-[#0D1210] py-3 text-xs font-semibold uppercase tracking-[0.1em] text-[#E4E8E6] select-none touch-none cursor-pointer"
        >
          <span
            aria-hidden="true"
            className="absolute inset-y-0 left-0 bg-[#D4846A]/35 transition-none"
            style={{ width: `${holdProgress}%` }}
          />
          <span className="relative z-10 inline-flex items-center gap-2">
            <Lock className="h-3.5 w-3.5 text-[#D4846A]" aria-hidden="true" />
            {holding
              ? `Keep holding… (${remainingSecs}s)`
              : 'Hold 3s to Exit Early'}
          </span>
        </button>

        {/* Option 2: Type Confirmation Phrase */}
        <div className="space-y-2 border-t border-[#1E2623] pt-4">
          <label className="block text-[10px] font-semibold uppercase tracking-[0.14em] text-[#7E8B85]">
            Or type &ldquo;{CONFIRM_PHRASE}&rdquo;
          </label>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={phrase}
              onChange={(e) => setPhrase(e.target.value)}
              placeholder={CONFIRM_PHRASE}
              autoComplete="off"
              data-testid="strict-exit-phrase-input"
              className="min-w-0 flex-1 rounded-full border border-[#232E29] bg-[#0D1210] px-3.5 py-2 text-xs text-[#E4E8E6] placeholder:text-[#7E8B85]/60 focus:border-[#D4846A]/60 focus:outline-none"
            />
            <button
              type="button"
              disabled={!phraseMatches}
              onClick={onConfirmExit}
              data-testid="strict-exit-confirm-button"
              className="shrink-0 rounded-full border border-[#D4846A]/50 bg-[#D4846A]/15 px-3.5 py-2 text-xs font-semibold text-[#D4846A] transition-colors hover:bg-[#D4846A]/25 disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
            >
              Exit
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={onCancel}
          className="w-full rounded-full bg-[#8FB580] py-2.5 text-xs font-semibold uppercase tracking-[0.1em] text-[#0B110D] transition-colors hover:bg-[#9CC18E] cursor-pointer"
        >
          Stay Locked In
        </button>
      </div>
    </div>
  );
}
