import { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Flame,
  Plus,
} from 'lucide-react';
import {
  formatLocalDateKey,
  parseDateKeyToLocal,
} from '@/features/calendar/utils/calendarDateUtils';
import {
  buildHabitCompletedSetMap,
  calculateHabitStreak,
  getHabitAccentMeta,
  isHabitScheduledOnDate,
} from '@/features/habits/utils/habitUtils';
import { useHabitsStore } from '@/features/habits/stores/useHabitsStore';
import { MobileHabitSheet } from '@/features/mobile/MobileHabitSheet';
import type { HabitRecord } from '@/services';
import { cn } from '@/utils/cn';

export interface MobileHabitsViewProps {
  externalCreateOpen?: boolean;
  onCloseExternalCreate?: () => void;
}

const DAY_INITIALS_MON_FIRST = ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as const;

function buildWeekDays(todayKey: string, weekOffset: number) {
  const today = parseDateKeyToLocal(todayKey);
  const mondayOffset = (today.getDay() + 6) % 7;
  const monday = new Date(today);
  monday.setDate(today.getDate() - mondayOffset + weekOffset * 7);

  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(monday);
    day.setDate(monday.getDate() + index);
    const dateKey = formatLocalDateKey(day);
    return {
      dateKey,
      letter: DAY_INITIALS_MON_FIRST[index] ?? '',
      dayNum: day.getDate(),
      isToday: dateKey === todayKey,
      isFuture: dateKey > todayKey,
    };
  });
}

function formatWeekLabel(
  weekOffset: number,
  weekDays: ReadonlyArray<{ dateKey: string }>,
): string {
  if (weekOffset === 0) return 'This Week';
  if (weekOffset === -1) return 'Last Week';
  const firstDay = weekDays[0];
  const lastDay = weekDays[weekDays.length - 1];
  if (!firstDay || !lastDay) return 'Week';
  const start = parseDateKeyToLocal(firstDay.dateKey).toLocaleDateString(
    'en-US',
    { month: 'short', day: 'numeric' },
  );
  const end = parseDateKeyToLocal(lastDay.dateKey).toLocaleDateString(
    'en-US',
    { month: 'short', day: 'numeric' },
  );
  return `${start} – ${end}`;
}

/**
 * Compact mobile Habits workspace with an interactive Mon–Sun week selector strip,
 * single-tap left check circles, and right-body tap targets opening the Detail & Edit sheet.
 */
export function MobileHabitsView({
  externalCreateOpen = false,
  onCloseExternalCreate,
}: MobileHabitsViewProps) {
  const habits = useHabitsStore((s) => s.habits);
  const logs = useHabitsStore((s) => s.logs);
  const initialized = useHabitsStore((s) => s.initialized);
  const initialize = useHabitsStore((s) => s.initialize);
  const toggleCompletion = useHabitsStore((s) => s.toggleCompletion);
  const toggleArchiveHabit = useHabitsStore((s) => s.toggleArchiveHabit);

  const todayKey = formatLocalDateKey(new Date());
  const [weekOffset, setWeekOffset] = useState(0);
  const [selectedDateKey, setSelectedDateKey] = useState(todayKey);
  const [showArchived, setShowArchived] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingHabit, setEditingHabit] = useState<HabitRecord | null>(null);

  useEffect(() => {
    if (externalCreateOpen) {
      setEditingHabit(null);
      setSheetOpen(true);
    }
  }, [externalCreateOpen]);

  useEffect(() => {
    if (!initialized) {
      void initialize();
    }
  }, [initialized, initialize]);

  const weekDays = useMemo(
    () => buildWeekDays(todayKey, weekOffset),
    [todayKey, weekOffset],
  );

  const completedMap = useMemo(() => buildHabitCompletedSetMap(logs), [logs]);

  const activeHabits = useMemo(
    () => habits.filter((h) => !h.isArchived),
    [habits],
  );

  const archivedHabits = useMemo(
    () => habits.filter((h) => h.isArchived),
    [habits],
  );

  const scheduledOnSelectedHabits = useMemo(
    () => activeHabits.filter((h) => isHabitScheduledOnDate(h, selectedDateKey)),
    [activeHabits, selectedDateKey],
  );

  const completedOnSelectedCount = useMemo(
    () =>
      scheduledOnSelectedHabits.filter((habit) =>
        (completedMap.get(habit.id) ?? new Set<string>()).has(selectedDateKey),
      ).length,
    [scheduledOnSelectedHabits, completedMap, selectedDateKey],
  );

  const handleShiftWeek = (delta: number) => {
    const nextOffset = Math.min(0, weekOffset + delta);
    setWeekOffset(nextOffset);
    if (nextOffset === 0) {
      setSelectedDateKey(todayKey);
    } else {
      const nextDays = buildWeekDays(todayKey, nextOffset);
      const lastSelectable =
        [...nextDays].reverse().find((d) => !d.isFuture) ?? nextDays[0];
      if (lastSelectable) {
        setSelectedDateKey(lastSelectable.dateKey);
      }
    }
  };

  const openCreateSheet = () => {
    setEditingHabit(null);
    setSheetOpen(true);
  };

  const openDetailSheet = (habit: HabitRecord) => {
    setEditingHabit(habit);
    setSheetOpen(true);
  };

  const weekLabel = formatWeekLabel(weekOffset, weekDays);

  return (
    <div className="flex h-full flex-col bg-[#0A0E0C]">
      {/* Header */}
      <div className="shrink-0 border-b border-[#1E2623] bg-[#0A0E0C] px-4 pt-3 pb-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h1 className="font-['Plus_Jakarta_Sans',sans-serif] text-xl font-semibold tracking-tight text-[#E4E8E6]">
              Habits
            </h1>
            <p
              data-testid="mobile-habits-counter"
              className="mt-0.5 text-xs tabular-nums text-[#7E8B85]"
            >
              {scheduledOnSelectedHabits.length > 0
                ? `${completedOnSelectedCount}/${scheduledOnSelectedHabits.length} completed`
                : activeHabits.length > 0
                  ? 'Rest day'
                  : 'No active habits yet'}
            </p>
          </div>

          <button
            type="button"
            onClick={openCreateSheet}
            data-testid="mobile-new-habit-btn"
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-[#d97757] px-3 text-xs font-medium text-white shadow-sm active:bg-[#c56749]"
          >
            <Plus className="h-3.5 w-3.5 stroke-[2.25]" />
            <span>New Habit</span>
          </button>
        </div>

        {/* Week Navigation + 7-Day Selector Strip */}
        <div className="mt-3 flex items-center justify-between gap-2">
          <div className="inline-flex items-center rounded-lg border border-[#1E2623] bg-[#0D1210] p-0.5 text-[11px] text-[#9DB0A8]">
            <button
              type="button"
              onClick={() => handleShiftWeek(-1)}
              aria-label="Previous week"
              className="flex h-6 w-6 items-center justify-center rounded-md text-[#7E8B85] active:bg-[#18221E] active:text-[#E4E8E6]"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setWeekOffset(0);
                setSelectedDateKey(todayKey);
              }}
              className="px-2 font-medium text-[#E4E8E6]"
            >
              {weekLabel}
            </button>
            <button
              type="button"
              disabled={weekOffset >= 0}
              onClick={() => handleShiftWeek(1)}
              aria-label="Next week"
              className="flex h-6 w-6 items-center justify-center rounded-md text-[#7E8B85] active:bg-[#18221E] active:text-[#E4E8E6] disabled:opacity-30"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {selectedDateKey !== todayKey ? (
            <button
              type="button"
              onClick={() => {
                setWeekOffset(0);
                setSelectedDateKey(todayKey);
              }}
              className="text-[11px] font-medium text-[#8AB8A3]"
            >
              Jump to Today
            </button>
          ) : null}
        </div>

        <div className="mt-2.5 grid grid-cols-7 gap-1.5">
          {weekDays.map((day) => {
            const selected = day.dateKey === selectedDateKey;
            return (
              <button
                key={day.dateKey}
                type="button"
                disabled={day.isFuture}
                data-testid={`mobile-habit-day-${day.dateKey}`}
                onClick={() => setSelectedDateKey(day.dateKey)}
                aria-pressed={selected}
                aria-label={`Select ${day.dateKey}`}
                className={cn(
                  'flex flex-col items-center justify-center rounded-xl border py-1.5 transition-colors',
                  day.isFuture
                    ? 'cursor-not-allowed border-[#161C19] bg-[#0B0F0D] text-[#3B443F]'
                    : selected
                      ? 'border-[#6E9E88] bg-[#16221D] text-[#E4E8E6]'
                      : 'border-[#1E2623] bg-[#0D1210] text-[#7E8B85] active:bg-[#151D1A]',
                )}
              >
                <span
                  className={cn(
                    'text-[10px] font-medium',
                    day.isToday && !selected && 'text-[#d97e5a]',
                  )}
                >
                  {day.letter}
                </span>
                <span
                  className={cn(
                    'mt-0.5 text-xs font-semibold tabular-nums',
                    selected ? 'text-[#8AB8A3]' : day.isToday ? 'text-[#E4E8E6]' : '',
                  )}
                >
                  {day.dayNum}
                </span>
                <span
                  className={cn(
                    'mt-0.5 h-1 w-1 rounded-full',
                    day.isToday ? 'bg-[#d97e5a]' : 'bg-transparent',
                  )}
                />
              </button>
            );
          })}
        </div>
      </div>

      {/* Scrollable Habit Rows */}
      <div className="flex-1 overflow-y-auto px-4 pt-3 pb-24">
        {activeHabits.length === 0 ? (
          <div className="rounded-xl border border-[#1E2623] bg-[#0D1210] px-5 py-10 text-center">
            <p className="text-sm font-medium text-[#E4E8E6]">No active habits yet</p>
            <p className="mt-1 text-xs text-[#7E8B85]">
              Create a daily or weekly habit to track streaks across devices.
            </p>
            <button
              type="button"
              onClick={openCreateSheet}
              className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-[#d97757] px-4 py-2 text-xs font-medium text-white active:bg-[#c56749]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New Habit</span>
            </button>
          </div>
        ) : (
          <div className="space-y-2.5">
            {activeHabits.map((habit) => {
              const completedSet = completedMap.get(habit.id) ?? new Set<string>();
              const isDone = completedSet.has(selectedDateKey);
              const scheduled = isHabitScheduledOnDate(habit, selectedDateKey);
              const streak = calculateHabitStreak(habit, completedSet, todayKey);
              const accent = getHabitAccentMeta(habit.accentColor);

              return (
                <div
                  key={habit.id}
                  data-testid={`mobile-habit-row-${habit.id}`}
                  className={cn(
                    'flex items-stretch overflow-hidden rounded-xl border transition-colors',
                    isDone
                      ? 'border-[#25362E] bg-[#0D1310]'
                      : 'border-[#1E2623] bg-[#0D1210]',
                  )}
                >
                  {/* Left Tap Target: Check Circle Only */}
                  <button
                    type="button"
                    data-testid={`habit-check-${habit.id}`}
                    onClick={() => void toggleCompletion(habit.id, selectedDateKey)}
                    aria-pressed={isDone}
                    aria-label={`${isDone ? 'Undo' : 'Complete'} ${habit.title} for ${selectedDateKey}`}
                    className="flex w-12 shrink-0 items-center justify-center border-r border-[#1E2623]/60 active:bg-[#16201C]"
                  >
                    <span
                      className={cn(
                        'flex h-[22px] w-[22px] items-center justify-center rounded-full border transition-all',
                        isDone
                          ? 'border-[#6FA38C] bg-[#4F7766] text-white'
                          : scheduled
                            ? 'border-[#3A4741] bg-[#0A0E0C]'
                            : 'border-dashed border-[#2C3631] bg-transparent opacity-60',
                      )}
                    >
                      {isDone ? <Check className="h-3.5 w-3.5 stroke-[2.5]" /> : null}
                    </span>
                  </button>

                  {/* Right Tap Target: Card Body Opens Detail & Edit Sheet */}
                  <button
                    type="button"
                    data-testid={`habit-body-${habit.id}`}
                    onClick={() => openDetailSheet(habit)}
                    aria-label={`View and edit ${habit.title}`}
                    className="flex min-w-0 flex-1 items-center justify-between gap-3 px-3.5 py-3 text-left active:bg-[#141B18]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span
                          className={cn(
                            'h-2 w-2 shrink-0 rounded-full',
                            accent.dotClass,
                            isDone && 'opacity-60',
                          )}
                          aria-hidden="true"
                        />
                        <span
                          className={cn(
                            'truncate text-sm font-medium transition-colors',
                            isDone
                              ? 'text-[#7E8B85] line-through'
                              : 'text-[#E4E8E6]',
                          )}
                        >
                          {habit.title}
                        </span>
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-1.5 pl-4">
                        <span className="rounded-md border border-[#1E2623] bg-[#131A17] px-1.5 py-0.5 text-[10px] font-medium text-[#8E9B95]">
                          {habit.category}
                        </span>
                        {!scheduled ? (
                          <span className="text-[10px] text-[#5F6D66]">
                            Rest day
                          </span>
                        ) : null}
                        {habit.description ? (
                          <span className="truncate text-[11px] text-[#6E7D76]">
                            · {habit.description}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    {/* Right Streak Badge */}
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span
                        data-testid={`habit-streak-${habit.id}`}
                        className={cn(
                          'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium tabular-nums',
                          streak > 0 || isDone
                            ? 'border-[#2D453B] bg-[#13201B] text-[#8AB8A3]'
                            : 'border-[#1E2623] bg-[#0A0E0C] text-[#7E8B85]',
                        )}
                      >
                        <Flame className="h-3 w-3" />
                        <span>{streak}d</span>
                      </span>
                    </div>
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Archived Habits */}
        {archivedHabits.length > 0 ? (
          <div className="mt-5">
            <button
              type="button"
              onClick={() => setShowArchived((prev) => !prev)}
              className="flex items-center gap-1.5 text-xs font-medium text-[#7E8B85]"
            >
              <Archive className="h-3.5 w-3.5" />
              <span>Archived ({archivedHabits.length})</span>
              <ChevronDown
                className={cn(
                  'h-3.5 w-3.5 transition-transform',
                  showArchived && 'rotate-180',
                )}
              />
            </button>

            {showArchived ? (
              <div className="mt-2 space-y-2 opacity-75">
                {archivedHabits.map((habit) => (
                  <div
                    key={habit.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-[#1E2623] bg-[#0D1210] px-3.5 py-2.5"
                  >
                    <button
                      type="button"
                      onClick={() => openDetailSheet(habit)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="truncate text-sm text-[#9DB0A8]">
                        {habit.title}
                      </p>
                      <p className="text-[11px] text-[#6E7D76]">{habit.category}</p>
                    </button>
                    <button
                      type="button"
                      onClick={() => void toggleArchiveHabit(habit.id)}
                      className="rounded-lg border border-[#1E2623] bg-[#131A17] px-2.5 py-1 text-[11px] font-medium text-[#8AB8A3]"
                    >
                      Restore
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      <MobileHabitSheet
        open={sheetOpen}
        habit={editingHabit}
        selectedDateKey={selectedDateKey}
        onClose={() => {
          setSheetOpen(false);
          onCloseExternalCreate?.();
        }}
      />
    </div>
  );
}
