import { useEffect, useMemo } from 'react';
import {
  ArrowRight,
  Laptop,
  Pause,
  Play,
  Shield,
  Smartphone,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { getTodayDateKey } from '@/features/calendar/utils/calendarDateUtils';
import { formatFocusSourceDeviceLabel } from '@/services';
import { cn } from '@/utils/cn';
import {
  FOCUS_SHIELD_PRESET_META,
  useFocusStore,
} from '../stores/useFocusStore';
import { formatFocusClock, formatFocusedToday } from '../utils/focusUtils';

export interface FocusActiveStatusBannerProps {
  /** Compact spacing for embedding inside Focus Setup or Mobile Today. */
  compact?: boolean;
  /** Shows an `Open` / `Focus` navigation link when rendered outside FocusPage. */
  showOpenButton?: boolean;
  className?: string;
}

/**
 * Freedom-inspired `Active` status card for Today/Home and Focus setup screens.
 * Displays `"No Active Sessions"` with Quick Start when idle, or live remaining
 * time, task title, and lock-in shield status when running/paused.
 */
export function FocusActiveStatusBanner({
  compact = false,
  showOpenButton = false,
  className,
}: FocusActiveStatusBannerProps) {
  const navigate = useNavigate();

  const status = useFocusStore((s) => s.status);
  const phase = useFocusStore((s) => s.phase);
  const mode = useFocusStore((s) => s.mode);
  const targetMinutes = useFocusStore((s) => s.targetMinutes);
  const elapsedMs = useFocusStore((s) => s.elapsedMs);
  const linkedTaskTitle = useFocusStore((s) => s.linkedTaskTitle);
  const shieldPreset = useFocusStore((s) => s.shieldPreset);
  const sourceDevice = useFocusStore((s) => s.sourceDevice);
  const isRemoteSession = useFocusStore((s) => s.isRemoteSession);
  const sessions = useFocusStore((s) => s.sessions);
  const initialized = useFocusStore((s) => s.initialized);
  const initialize = useFocusStore((s) => s.initialize);
  const start = useFocusStore((s) => s.start);
  const toggleRunning = useFocusStore((s) => s.toggleRunning);
  const joinMirrorLockIn = useFocusStore((s) => s.joinMirrorLockIn);

  useEffect(() => {
    if (!initialized) void initialize();
  }, [initialized, initialize]);

  const todayKey = getTodayDateKey();
  const focusedTodayLabel = useMemo(
    () => formatFocusedToday(sessions, todayKey),
    [sessions, todayKey],
  );

  const isRunning = status === 'running';
  const isPaused = status === 'paused';
  const isActive = isRunning || isPaused;
  const isBreak = phase === 'break';

  const targetMs = targetMinutes * 60_000;
  const clockMs =
    mode === 'countdown' ? Math.max(0, targetMs - elapsedMs) : elapsedMs;
  const clockLabel = formatFocusClock(
    clockMs,
    mode === 'countdown' ? 'ceil' : 'floor',
  );

  const shieldLabel = FOCUS_SHIELD_PRESET_META[shieldPreset].label;
  const sourceDeviceLabel = formatFocusSourceDeviceLabel(sourceDevice);

  const handleQuickStart = () => {
    if (!isActive) {
      start();
    }
    if (showOpenButton) {
      navigate('/focus');
    }
  };

  const handleJoinMirror = () => {
    joinMirrorLockIn();
    navigate('/focus');
  };

  return (
    <section
      aria-label="Active focus session status"
      data-testid="focus-active-banner"
      className={cn(
        'rounded-2xl border border-[#232E29] bg-[#151C19]',
        compact ? 'px-4 py-3' : 'px-4 py-3.5 sm:px-5',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={cn(
                'h-2 w-2 shrink-0 rounded-full',
                isRunning
                  ? isBreak
                    ? 'bg-[#D4846A]'
                    : 'bg-[#8FB580] animate-pulse'
                  : isPaused
                    ? 'bg-[#D4846A]'
                    : 'bg-[#7E8B85]/50',
              )}
              aria-hidden="true"
            />
            <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#7E8B85]">
              Active
            </span>
            {isActive && !isBreak && shieldPreset !== 'off' ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-[#8FB580]/35 bg-[#8FB580]/12 px-2 py-0.5 text-[10px] font-medium text-[#8FB580]">
                <Shield className="h-2.5 w-2.5" aria-hidden="true" />
                <span>{shieldLabel}</span>
              </span>
            ) : null}
            {isActive && isRemoteSession && sourceDevice ? (
              <span
                data-testid="focus-synced-device-badge"
                className="inline-flex items-center gap-1 rounded-full border border-[#8FB580]/30 bg-[#8FB580]/10 px-2 py-0.5 text-[10px] font-medium text-[#8FB580]"
              >
                {sourceDevice === 'mobile' ? (
                  <Smartphone className="h-2.5 w-2.5" aria-hidden="true" />
                ) : (
                  <Laptop className="h-2.5 w-2.5" aria-hidden="true" />
                )}
                <span>Synced · Started on {sourceDeviceLabel}</span>
              </span>
            ) : null}
          </div>

          {isActive ? (
            <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
              <span
                className={cn(
                  'text-lg font-semibold tabular-nums leading-tight',
                  isBreak ? 'text-[#D4846A]' : 'text-[#8FB580]',
                )}
              >
                {clockLabel}
              </span>
              <span className="truncate text-sm font-medium text-[#E4E8E6]">
                {isBreak
                  ? 'Break Session'
                  : linkedTaskTitle ?? 'Free Focus'}
              </span>
              {isPaused ? (
                <span className="text-[11px] font-medium text-[#D4846A]">
                  Paused
                </span>
              ) : null}
            </div>
          ) : (
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <p className="text-sm font-medium text-[#E4E8E6]">
                No Active Sessions
              </p>
              <span className="text-xs text-[#7E8B85] tabular-nums">
                {focusedTodayLabel !== '0m'
                  ? `· ${focusedTodayLabel} focused today`
                  : '· Ready when you are'}
              </span>
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {isActive ? (
            <>
              <button
                type="button"
                onClick={toggleRunning}
                aria-label={isRunning ? 'Pause session' : 'Resume session'}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#232E29] bg-[#0D1210] text-[#E4E8E6] transition-colors hover:border-[#8FB580]/50 hover:text-[#8FB580] cursor-pointer"
              >
                {isRunning ? (
                  <Pause className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                ) : (
                  <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                )}
              </button>
              {isRemoteSession ? (
                <button
                  type="button"
                  onClick={handleJoinMirror}
                  aria-label="Join / Mirror Lock-In"
                  data-testid="focus-join-mirror-btn"
                  className="inline-flex items-center gap-1 rounded-full border border-[#8FB580]/50 bg-[#8FB580] px-3 py-1.5 text-xs font-semibold text-[#0B110D] transition-colors hover:bg-[#9CC18E] cursor-pointer"
                >
                  <span>Join Lock-In</span>
                  <ArrowRight className="h-3 w-3" aria-hidden="true" />
                </button>
              ) : showOpenButton ? (
                <button
                  type="button"
                  onClick={() => navigate('/focus')}
                  className="inline-flex items-center gap-1 rounded-full bg-[#8FB580]/15 px-3 py-1.5 text-xs font-medium text-[#8FB580] transition-colors hover:bg-[#8FB580]/25 cursor-pointer"
                >
                  <span>Open</span>
                  <ArrowRight className="h-3 w-3" aria-hidden="true" />
                </button>
              ) : null}
            </>
          ) : showOpenButton ? (
            <button
              type="button"
              onClick={handleQuickStart}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#8FB580]/45 bg-[#8FB580]/15 px-3 py-1.5 text-xs font-semibold text-[#8FB580] transition-colors hover:bg-[#8FB580]/25 cursor-pointer"
            >
              <Play className="h-3 w-3 fill-current" aria-hidden="true" />
              <span>Quick Start</span>
            </button>
          ) : null}
        </div>
      </div>
    </section>
  );
}
