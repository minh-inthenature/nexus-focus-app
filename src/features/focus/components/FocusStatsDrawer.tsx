import { useEffect, useMemo, useState } from 'react';
import { BarChart2, Flame, Trash2, X } from 'lucide-react';
import {
  computeFocusSummary,
  computeHeatmap90Days,
  computeLast7DaysFocus,
  computeTaskBreakdown,
  formatDurationCompact,
} from '@/features/focus/utils/focusUtils';
import type { FocusSessionRecord, TaskRecord } from '@/services';
import { cn } from '@/utils/cn';

const DAILY_GOAL_STORAGE_KEY = 'nexus:focus-daily-goal-min';
const DEFAULT_DAILY_GOAL_MINUTES = 120;

const HEATMAP_STEP_COLORS: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: '#161D1A',
  1: '#21332B',
  2: '#345748',
  3: '#4F7C69',
  4: '#6E9E88',
};

function loadDailyGoalMinutes(): number {
  if (typeof window === 'undefined') return DEFAULT_DAILY_GOAL_MINUTES;
  try {
    const raw = window.localStorage.getItem(DAILY_GOAL_STORAGE_KEY);
    if (!raw) return DEFAULT_DAILY_GOAL_MINUTES;
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 15 && parsed <= 720) {
      return Math.round(parsed);
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_DAILY_GOAL_MINUTES;
}

function saveDailyGoalMinutes(minutes: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DAILY_GOAL_STORAGE_KEY, String(minutes));
  } catch {
    // ignore storage errors
  }
}

export interface FocusStatsDrawerProps {
  open: boolean;
  onClose: () => void;
  sessions: readonly FocusSessionRecord[];
  tasks: readonly TaskRecord[];
  onDeleteSession: (sessionId: string) => Promise<void>;
}

/**
 * Calm, zero-dependency Focus Insights slide-over drawer displaying 4 summary
 * metrics, a 7-day bar chart with editable daily goal, a 90-day consistency
 * heatmap, a task/group breakdown, and a deletable recent session log.
 */
export function FocusStatsDrawer({
  open,
  onClose,
  sessions,
  tasks,
  onDeleteSession,
}: FocusStatsDrawerProps) {
  const [dailyGoalMinutes, setDailyGoalMinutes] = useState<number>(
    loadDailyGoalMinutes,
  );
  const [editingGoal, setEditingGoal] = useState(false);
  const [goalDraft, setGoalDraft] = useState(String(dailyGoalMinutes));
  const [hoveredDay, setHoveredDay] = useState<{
    label: string;
    minutes: number;
  } | null>(null);
  const [hoveredCell, setHoveredCell] = useState<{
    dateKey: string;
    minutes: number;
  } | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  const now = new Date();
  const summary = useMemo(
    () => computeFocusSummary(sessions, now),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sessions],
  );
  const last7Days = useMemo(
    () => computeLast7DaysFocus(sessions, now),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sessions],
  );
  const heatmap90 = useMemo(
    () => computeHeatmap90Days(sessions, now),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sessions],
  );
  const breakdown = useMemo(
    () => computeTaskBreakdown(sessions, tasks, now),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sessions, tasks],
  );

  const taskById = useMemo(
    () => new Map(tasks.map((t) => [t.id, t])),
    [tasks],
  );

  const heatmapWeeks = useMemo(() => {
    const weeks: Array<typeof heatmap90> = [];
    for (let i = 0; i < heatmap90.length; i += 7) {
      weeks.push(heatmap90.slice(i, i + 7));
    }
    return weeks;
  }, [heatmap90]);

  if (!open) return null;

  const maxChartMinutes = Math.max(
    dailyGoalMinutes,
    ...last7Days.map((d) => d.minutes),
    60,
  );
  const goalLineBottomPercent = Math.min(
    100,
    Math.max(4, Math.round((dailyGoalMinutes / maxChartMinutes) * 100)),
  );

  const commitGoal = () => {
    const parsed = Number(goalDraft);
    if (Number.isFinite(parsed) && parsed >= 15 && parsed <= 720) {
      const clamped = Math.round(parsed);
      setDailyGoalMinutes(clamped);
      saveDailyGoalMinutes(clamped);
      setGoalDraft(String(clamped));
    } else {
      setGoalDraft(String(dailyGoalMinutes));
    }
    setEditingGoal(false);
  };

  const handleDelete = async (sessionId: string) => {
    setDeletingId(sessionId);
    try {
      await onDeleteSession(sessionId);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      data-testid="focus-stats-drawer"
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Focus Insights"
        className="flex h-full w-full max-w-lg flex-col border-l border-[#1E2623] bg-[#0D1210] text-[#E4E8E6]"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#1E2623] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <BarChart2 className="h-4 w-4 text-[#6E9E88]" aria-hidden="true" />
            <div>
              <h2 className="font-editorial text-lg font-normal text-[#E4E8E6]">
                Focus Insights
              </h2>
              <p className="text-[11px] text-[#7E8B85]">
                Synced across devices via IndexedDB &amp; Supabase
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Focus Insights"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-[#1E2623] bg-[#111614] text-[#7E8B85] transition-colors hover:text-[#E4E8E6] cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5 [scrollbar-width:thin] [scrollbar-color:#1E2623_transparent]">
          {/* 1. Summary Strip */}
          <section aria-label="Focus summary metrics" className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-xl border border-[#1E2623] bg-[#111614] p-3">
              <div className="text-[10px] uppercase tracking-wider text-[#7E8B85]">
                Today
              </div>
              <div className="mt-1 text-lg font-medium tabular-nums text-[#E4E8E6]">
                {formatDurationCompact(summary.todayMinutes)}
              </div>
              <div className="mt-0.5 text-[11px] text-[#7E8B85] tabular-nums">
                {summary.todaySessions}{' '}
                {summary.todaySessions === 1 ? 'session' : 'sessions'}
              </div>
            </div>

            <div className="rounded-xl border border-[#1E2623] bg-[#111614] p-3">
              <div className="text-[10px] uppercase tracking-wider text-[#7E8B85]">
                This Week
              </div>
              <div className="mt-1 text-lg font-medium tabular-nums text-[#E4E8E6]">
                {formatDurationCompact(summary.weekMinutes)}
              </div>
              <div className="mt-0.5 text-[11px] text-[#7E8B85]">
                Last 7 days
              </div>
            </div>

            <div className="rounded-xl border border-[#1E2623] bg-[#111614] p-3">
              <div className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-[#7E8B85]">
                <Flame className="h-3 w-3 text-[#D4846A]" aria-hidden="true" />
                <span>Streak</span>
              </div>
              <div className="mt-1 text-lg font-medium tabular-nums text-[#E4E8E6]">
                {summary.streakDays}d
              </div>
              <div className="mt-0.5 text-[11px] text-[#7E8B85]">
                Consecutive
              </div>
            </div>

            <div className="rounded-xl border border-[#1E2623] bg-[#111614] p-3">
              <div className="text-[10px] uppercase tracking-wider text-[#7E8B85]">
                Avg. Session
              </div>
              <div className="mt-1 text-lg font-medium tabular-nums text-[#E4E8E6]">
                {summary.avgSessionMinutes}m
              </div>
              <div className="mt-0.5 text-[11px] text-[#7E8B85] tabular-nums">
                {sessions.length} total
              </div>
            </div>
          </section>

          {/* 2. Last 7 Days Bar Chart */}
          <section className="rounded-xl border border-[#1E2623] bg-[#111614] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-medium text-[#E4E8E6]">
                  Last 7 Days
                </h3>
                <p className="text-[11px] text-[#7E8B85] tabular-nums">
                  {hoveredDay
                    ? `${hoveredDay.label}: ${formatDurationCompact(hoveredDay.minutes)}`
                    : 'Hover a bar for daily minutes'}
                </p>
              </div>

              {editingGoal ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    commitGoal();
                  }}
                  className="flex items-center gap-1.5"
                >
                  <label className="text-[11px] text-[#7E8B85]">
                    Goal (m):
                  </label>
                  <input
                    type="number"
                    min={15}
                    max={720}
                    step={15}
                    autoFocus
                    value={goalDraft}
                    onChange={(e) => setGoalDraft(e.target.value)}
                    onBlur={commitGoal}
                    className="h-6 w-16 rounded border border-[#1E2623] bg-[#0D1210] px-2 text-right text-[11px] tabular-nums text-[#E4E8E6] outline-none focus:border-[#6E9E88]"
                  />
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setGoalDraft(String(dailyGoalMinutes));
                    setEditingGoal(true);
                  }}
                  title="Edit daily focus target"
                  className="rounded-full border border-[#1E2623] bg-[#0D1210] px-2.5 py-1 text-[10px] text-[#7E8B85] tabular-nums transition-colors hover:border-[#6E9E88]/60 hover:text-[#E4E8E6] cursor-pointer"
                >
                  Goal: {formatDurationCompact(dailyGoalMinutes)}/day
                </button>
              )}
            </div>

            <div className="relative h-36 pt-3">
              {/* Dashed daily target line */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 border-t border-dashed border-[#D4846A]/45"
                style={{ bottom: `calc(${goalLineBottomPercent}% * 0.8 + 20px)` }}
              />

              <div className="flex h-full items-end justify-between gap-2">
                {last7Days.map((day) => {
                  const heightPercent =
                    day.minutes > 0
                      ? Math.max(6, Math.round((day.minutes / maxChartMinutes) * 100))
                      : 0;
                  const metGoal = day.minutes >= dailyGoalMinutes;
                  return (
                    <div
                      key={day.dateKey}
                      onMouseEnter={() =>
                        setHoveredDay({ label: day.label, minutes: day.minutes })
                      }
                      onMouseLeave={() => setHoveredDay(null)}
                      title={`${day.label}: ${day.minutes}m`}
                      className="group flex h-full flex-1 flex-col items-center justify-end gap-1.5"
                    >
                      <div className="flex w-full flex-1 items-end justify-center">
                        <div
                          className={cn(
                            'w-full max-w-[26px] rounded-t-md transition-all duration-200',
                            day.minutes === 0
                              ? 'h-1 bg-[#161D1A]'
                              : metGoal
                                ? 'bg-[#6E9E88]'
                                : 'bg-[#6E9E88]/75 group-hover:bg-[#6E9E88]',
                          )}
                          style={
                            day.minutes > 0
                              ? { height: `${heightPercent}%` }
                              : undefined
                          }
                        />
                      </div>
                      <span className="text-[10px] text-[#7E8B85]">
                        {day.shortLabel}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          {/* 3. 90-Day Consistency Heatmap */}
          <section className="rounded-xl border border-[#1E2623] bg-[#111614] p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-medium text-[#E4E8E6]">
                  90-Day Consistency
                </h3>
                <p className="text-[11px] text-[#7E8B85] tabular-nums">
                  {hoveredCell
                    ? `${hoveredCell.dateKey} · ${formatDurationCompact(hoveredCell.minutes)}`
                    : 'Last 90 days of completed sessions'}
                </p>
              </div>
              <div className="flex items-center gap-1 text-[10px] text-[#7E8B85]">
                <span>Less</span>
                {([0, 1, 2, 3, 4] as const).map((step) => (
                  <span
                    key={step}
                    className="h-2.5 w-2.5 rounded-[2px]"
                    style={{ backgroundColor: HEATMAP_STEP_COLORS[step] }}
                  />
                ))}
                <span>More</span>
              </div>
            </div>

            <div className="overflow-x-auto pb-1">
              <div className="inline-flex gap-1">
                {heatmapWeeks.map((week, weekIdx) => (
                  <div key={weekIdx} className="flex flex-col gap-1">
                    {week.map((cell) => (
                      <div
                        key={cell.dateKey}
                        onMouseEnter={() =>
                          setHoveredCell({
                            dateKey: cell.dateKey,
                            minutes: cell.minutes,
                          })
                        }
                        onMouseLeave={() => setHoveredCell(null)}
                        title={`${cell.dateKey}: ${cell.minutes}m`}
                        className="h-3 w-3 rounded-[2px] border border-[#1E2623]/60 transition-transform hover:scale-110"
                        style={{
                          backgroundColor: HEATMAP_STEP_COLORS[cell.intensity],
                        }}
                      />
                    ))}
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* 4. Time by Task / Group Breakdown */}
          <section className="rounded-xl border border-[#1E2623] bg-[#111614] p-4">
            <h3 className="text-xs font-medium text-[#E4E8E6]">
              This Week by Task / Group
            </h3>
            {breakdown.length === 0 ? (
              <p className="mt-2 text-xs text-[#7E8B85]">
                No completed focus sessions recorded this week yet.
              </p>
            ) : (
              <div className="mt-3 space-y-2.5">
                {breakdown.slice(0, 6).map((item) => (
                  <div key={item.key} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="truncate text-[#E4E8E6]">
                        {item.label}
                      </span>
                      <span className="shrink-0 text-[11px] tabular-nums text-[#7E8B85]">
                        {formatDurationCompact(item.minutes)} · {item.percent}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#161D1A]">
                      <div
                        className="h-full rounded-full bg-[#6E9E88]"
                        style={{ width: `${Math.max(4, item.percent)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 5. Recent Sessions Log */}
          <section className="rounded-xl border border-[#1E2623] bg-[#111614] p-4">
            <h3 className="text-xs font-medium text-[#E4E8E6]">
              Recent Sessions
            </h3>
            {sessions.length === 0 ? (
              <p className="mt-2 text-xs text-[#7E8B85]">
                Completed focus blocks will appear here.
              </p>
            ) : (
              <ul className="mt-3 max-h-60 divide-y divide-[#1E2623] overflow-y-auto pr-1 [scrollbar-width:thin] [scrollbar-color:#1E2623_transparent]">
                {sessions.slice(0, 25).map((session) => {
                  const parsed = new Date(session.completedAt);
                  const dateLabel = Number.isNaN(parsed.getTime())
                    ? session.completedAt
                    : parsed.toLocaleDateString([], {
                        month: 'short',
                        day: 'numeric',
                      });
                  const timeLabel = Number.isNaN(parsed.getTime())
                    ? ''
                    : parsed.toLocaleTimeString([], {
                        hour: 'numeric',
                        minute: '2-digit',
                      });
                  const liveTaskTitle = session.taskId
                    ? taskById.get(session.taskId)?.title
                    : undefined;
                  const label =
                    liveTaskTitle || session.taskTitle || 'Free focus';

                  return (
                    <li
                      key={session.id}
                      className="flex items-center justify-between gap-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium text-[#E4E8E6]">
                          {label}
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#7E8B85] tabular-nums">
                          {dateLabel}
                          {timeLabel ? ` · ${timeLabel}` : ''} ·{' '}
                          <span className="text-[#6E9E88]">
                            {formatDurationCompact(session.durationMinutes)}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={deletingId === session.id}
                        onClick={() => void handleDelete(session.id)}
                        aria-label={`Delete session ${label}`}
                        title="Delete session"
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[#7E8B85] transition-colors hover:bg-[#161D1A] hover:text-[#D4846A] disabled:opacity-40 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      </aside>
    </div>
  );
}
