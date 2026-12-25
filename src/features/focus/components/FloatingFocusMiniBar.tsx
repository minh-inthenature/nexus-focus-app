import { Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTasksStore } from '@/features/tasks/stores/useTasksStore';
import { useFocusAudio } from '@/hooks/useFocusAudio';
import { formatFocusSourceDeviceLabel } from '@/services';
import { cn } from '@/utils/cn';
import { useFocusStore } from '../stores/useFocusStore';
import { formatFocusClock } from '../utils/focusUtils';

export interface FloatingFocusMiniBarProps {
  variant?: 'desktop' | 'mobile';
}

/**
 * Unobtrusive corner mini-timer shown while navigating other workspaces with
 * an active or paused Focus session.
 */
export function FloatingFocusMiniBar({
  variant = 'desktop',
}: FloatingFocusMiniBarProps) {
  const { pathname } = useLocation();
  const navigate = useNavigate();

  const status = useFocusStore((s) => s.status);
  const mode = useFocusStore((s) => s.mode);
  const phase = useFocusStore((s) => s.phase);
  const targetMinutes = useFocusStore((s) => s.targetMinutes);
  const elapsedMs = useFocusStore((s) => s.elapsedMs);
  const linkedTaskId = useFocusStore((s) => s.linkedTaskId);
  const linkedTaskTitle = useFocusStore((s) => s.linkedTaskTitle);
  const sourceDevice = useFocusStore((s) => s.sourceDevice);
  const isRemoteSession = useFocusStore((s) => s.isRemoteSession);
  const toggleRunning = useFocusStore((s) => s.toggleRunning);

  const { soundscape, muted, toggleMuted } = useFocusAudio();
  const tasks = useTasksStore((s) => s.tasks);

  if (
    pathname.startsWith('/focus') ||
    (status !== 'running' && status !== 'paused')
  ) {
    return null;
  }

  const liveTaskTitle =
    (linkedTaskId
      ? tasks.find((t) => t.id === linkedTaskId)?.title
      : undefined) ?? linkedTaskTitle;

  const clockMs =
    mode === 'countdown'
      ? Math.max(0, targetMinutes * 60_000 - elapsedMs)
      : elapsedMs;
  const clockLabel = formatFocusClock(
    clockMs,
    mode === 'countdown' ? 'ceil' : 'floor',
  );

  return (
    <div
      data-testid="floating-focus-minibar"
      className={cn(
        'flex items-center gap-1.5 rounded-full border border-border bg-card pl-3 pr-1.5 py-1.5 text-xs text-foreground shadow-md [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210] [.forest_&]:text-[#E4E8E6]',
        variant === 'mobile'
          ? 'fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-4 z-30 max-w-[calc(100vw-6.5rem)]'
          : 'fixed bottom-5 right-5 z-40 max-w-xs',
      )}
    >
      <button
        type="button"
        onClick={() => navigate('/focus')}
        aria-label={phase === 'break' ? 'Return to Break timer' : 'Return to Focus timer'}
        className="flex min-w-0 items-center gap-2 pr-0.5 text-left transition-opacity hover:opacity-85 cursor-pointer"
      >
        <span
          className={cn(
            'h-2 w-2 shrink-0 rounded-full',
            status === 'running'
              ? phase === 'break'
                ? 'bg-[#D4846A]'
                : 'bg-[#6E9E88]'
              : 'bg-[#D4846A]',
          )}
          aria-hidden="true"
        />
        <span className="shrink-0 font-medium tabular-nums text-foreground [.forest_&]:text-[#E4E8E6]">
          {clockLabel}
        </span>
        {phase === 'break' ? (
          <span className="shrink-0 rounded bg-[#D4846A]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#D4846A]">
            Break
          </span>
        ) : null}
        {liveTaskTitle && phase !== 'break' ? (
          <span className="truncate text-muted-foreground [.forest_&]:text-[#7E8B85]">· {liveTaskTitle}</span>
        ) : isRemoteSession && sourceDevice ? (
          <span className="shrink-0 text-[10px] text-[#8FB580]">
            · {formatFocusSourceDeviceLabel(sourceDevice)}
          </span>
        ) : null}
      </button>

      {soundscape !== 'off' ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            toggleMuted();
          }}
          aria-label={muted ? 'Unmute ambient sound' : 'Mute ambient sound'}
          title={muted ? 'Unmute ambient sound' : 'Mute ambient sound'}
          className={cn(
            'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[#1E2623] bg-[#111614] transition-colors cursor-pointer',
            muted
              ? 'text-[#7E8B85] hover:text-[#E4E8E6]'
              : 'text-[#6E9E88] hover:border-[#6E9E88]/60',
          )}
        >
          {muted ? (
            <VolumeX className="h-3 w-3" aria-hidden="true" />
          ) : (
            <Volume2 className="h-3 w-3" aria-hidden="true" />
          )}
        </button>
      ) : null}

      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          toggleRunning();
        }}
        aria-label={status === 'running' ? 'Pause focus timer' : 'Resume focus timer'}
        title={status === 'running' ? 'Pause' : 'Resume'}
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[#1E2623] bg-[#111614] text-[#E4E8E6] transition-colors hover:border-[#6E9E88]/60 hover:text-[#6E9E88] cursor-pointer"
      >
        {status === 'running' ? (
          <Pause className="h-3 w-3" aria-hidden="true" />
        ) : (
          <Play className="h-3 w-3 ml-0.5" aria-hidden="true" />
        )}
      </button>
    </div>
  );
}
