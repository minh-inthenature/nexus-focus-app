import { useEffect, useMemo, useState } from 'react';
import { Archive, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import {
  addDays,
  getTodayDateKey,
} from '@/features/calendar/utils/calendarDateUtils';
import { HabitFocusCard } from '@/features/habits/components/HabitFocusCard';
import { useHabitsStore } from '@/features/habits/stores/useHabitsStore';
import {
  buildHabitCompletedSetMap,
  calculateHabitsSummaryPulse,
  formatShortHabitWeekRange,
  getTwelveWeekMatrixColumns,
  getWeekDateKeys,
} from '@/features/habits/utils/habitUtils';
import type { HabitRecord } from '@/services';
import { cn } from '@/utils/cn';
import { MobileHabitSheet } from './MobileHabitSheet';

const EMPTY_COMPLETED_DATES: ReadonlySet<string> = new Set();

export interface MobileHabitsViewProps {
  externalCreateOpen?: boolean;
  onCloseExternalCreate?: () => void;
}

/**
 * Mobile Habits tab pairing a compact week switcher and inline summary pulse
 * with self-contained Habit Focus Cards and stacked 12-week matrices.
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
  const deleteHabit = useHabitsStore((s) => s.deleteHabit);

  const todayKey = getTodayDateKey();
  const [weekAnchorKey, setWeekAnchorKey] = useState(todayKey);
  const [showArchived, setShowArchived] = useState(false);
  const [localCreateOpen, setLocalCreateOpen] = useState(false);
  const [editingHabit, setEditingHabit] = useState<HabitRecord | null>(null);

  useEffect(() => {
    if (!initialized) void initialize();
  }, [initialized, initialize]);

  const weekKeys = useMemo(
    () => getWeekDateKeys(weekAnchorKey),
    [weekAnchorKey],
  );
  const weekRangeLabel = useMemo(
    () => formatShortHabitWeekRange(weekKeys),
    [weekKeys],
  );
  const matrixColumns = useMemo(
    () => getTwelveWeekMatrixColumns(todayKey),
    [todayKey],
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
  const visibleHabits = showArchived ? archivedHabits : activeHabits;

  const pulse = useMemo(
    () =>
      calculateHabitsSummaryPulse(activeHabits, completedMap, weekKeys, todayKey),
    [activeHabits, completedMap, weekKeys, todayKey],
  );

  const sheetOpen = externalCreateOpen || localCreateOpen || editingHabit !== null;

  const handleCloseSheet = () => {
    setLocalCreateOpen(false);
    setEditingHabit(null);
    onCloseExternalCreate?.();
  };

  return (
    <div className="px-4 py-4 space-y-4 font-sans">
      {/* Inline Pulse & Week Controls */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center rounded-lg border border-[#1E2623] bg-[#111614] p-0.5">
            <button
              type="button"
              onClick={() => setWeekAnchorKey((k) => addDays(k, -7))}
              aria-label="Previous week"
              className="flex h-7 w-7 items-center justify-center rounded-md text-[#7E8B85] transition-colors active:bg-[#18221E] hover:text-[#E4E8E6]"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setWeekAnchorKey(todayKey)}
              className="px-2.5 text-xs font-medium text-[#E4E8E6]"
            >
              This Week
            </button>
            <button
              type="button"
              onClick={() => setWeekAnchorKey((k) => addDays(k, 7))}
              aria-label="Next week"
              className="flex h-7 w-7 items-center justify-center rounded-md text-[#7E8B85] transition-colors active:bg-[#18221E] hover:text-[#E4E8E6]"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {archivedHabits.length > 0 && (
              <button
                type="button"
                onClick={() => setShowArchived((prev) => !prev)}
                className={cn(
                  'inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium',
                  showArchived
                    ? 'border-[#6fa38c]/45 bg-[#18221E] text-[#6fa38c]'
                    : 'border-[#1E2623] bg-[#111614] text-[#7E8B85]',
                )}
              >
                <Archive className="h-3 w-3" />
                <span>{showArchived ? 'Active' : `${archivedHabits.length}`}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setLocalCreateOpen(true)}
              className="inline-flex items-center gap-1 rounded-lg bg-[#d97e5a] px-2.5 py-1.5 text-xs font-semibold text-[#0A0E0C] active:bg-[#e18c6a]"
            >
              <Plus className="h-3.5 w-3.5 stroke-[2.25]" />
              <span>Habit</span>
            </button>
          </div>
        </div>

        <p className="text-[11px] leading-relaxed text-[#7E8B85] tabular-nums">
          {activeHabits.length > 0
            ? `${pulse.weekRangeLabel} · ${pulse.todayDone}/${pulse.todayTotal} today · ${pulse.weekRate}% this week · ${pulse.bestStreak}d best streak`
            : `${weekRangeLabel} · Daily & weekly consistency tracker`}
        </p>
      </div>

      {/* Focus Cards */}
      {visibleHabits.length === 0 ? (
        <div className="rounded-xl border border-[#1E2623] bg-[#111614] px-3.5 py-6 text-center text-xs text-[#7E8B85]">
          {showArchived ? (
            <div className="space-y-2">
              <p>No archived habits.</p>
              <button
                type="button"
                onClick={() => setShowArchived(false)}
                className="inline-flex items-center rounded-lg border border-[#1E2623] bg-[#141A17] px-3 py-1.5 text-xs font-medium text-[#E4E8E6]"
              >
                Back to Active Habits
              </button>
            </div>
          ) : (
            'No habits yet. Tap + Habit to create your first daily ritual.'
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {visibleHabits.map((habit) => (
            <HabitFocusCard
              key={habit.id}
              habit={habit}
              completedSet={completedMap.get(habit.id) ?? EMPTY_COMPLETED_DATES}
              weekKeys={weekKeys}
              matrixColumns={matrixColumns}
              todayKey={todayKey}
              onToggleCompletion={toggleCompletion}
              onEdit={setEditingHabit}
              onToggleArchive={toggleArchiveHabit}
              onDelete={deleteHabit}
            />
          ))}
        </div>
      )}

      <MobileHabitSheet
        open={sheetOpen}
        habit={editingHabit}
        onClose={handleCloseSheet}
      />
    </div>
  );
}
