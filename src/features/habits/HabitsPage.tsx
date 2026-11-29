import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ChevronLeft,
  ChevronRight,
  Plus,
  Repeat,
} from 'lucide-react';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingState } from '@/components/common/LoadingState';
import { Button } from '@/components/ui/button';
import {
  addDays,
  getTodayDateKey,
} from '@/features/calendar/utils/calendarDateUtils';
import type { HabitRecord } from '@/services';
import { HabitEditorDialog } from './components/HabitEditorDialog';
import { HabitFocusCard } from './components/HabitFocusCard';
import { useHabitsStore } from './stores/useHabitsStore';
import {
  buildHabitCompletedSetMap,
  calculateHabitsSummaryPulse,
  formatShortHabitWeekRange,
  getTwelveWeekMatrixColumns,
  getWeekDateKeys,
} from './utils/habitUtils';

const EMPTY_COMPLETED_DATES: ReadonlySet<string> = new Set();

/**
 * Habits tracker view with an inline summary pulse, week switcher,
 * and self-contained two-zone Focus Cards paired with 12-week matrices.
 */
export function HabitsPage() {
  const {
    habits,
    logs,
    initialized,
    loading,
    showArchived,
    editorOpen,
    editingHabitId,
    initialize,
    setShowArchived,
    openCreateModal,
    openEditModal,
    closeEditor,
    createHabit,
    updateHabit,
    toggleArchiveHabit,
    deleteHabit,
    toggleCompletion,
  } = useHabitsStore();

  const todayKey = getTodayDateKey();
  const [weekAnchorKey, setWeekAnchorKey] = useState(todayKey);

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
  const visibleHabits = useMemo(
    () => habits.filter((h) => (showArchived ? h.isArchived : !h.isArchived)),
    [habits, showArchived],
  );
  const archivedCount = useMemo(
    () => habits.filter((h) => h.isArchived).length,
    [habits],
  );

  const pulse = useMemo(
    () =>
      calculateHabitsSummaryPulse(activeHabits, completedMap, weekKeys, todayKey),
    [activeHabits, completedMap, weekKeys, todayKey],
  );

  const editingHabit = useMemo(
    () =>
      editingHabitId ? habits.find((h) => h.id === editingHabitId) ?? null : null,
    [habits, editingHabitId],
  );

  const handleEditHabit = useCallback(
    (habit: HabitRecord) => {
      openEditModal(habit.id);
    },
    [openEditModal],
  );

  if (loading && !initialized) {
    return <LoadingState label="Loading Habits…" />;
  }

  return (
    <div className="mx-auto w-full max-w-[880px] 2xl:max-w-[1360px] space-y-6 px-4 py-6 sm:px-6 font-sans">
      <header className="flex flex-col gap-3 border-b border-white/[0.06] pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 space-y-1">
          <h1
            className="text-2xl font-semibold tracking-tight text-foreground"
            style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}
          >
            Habits
          </h1>
          <p className="text-xs text-[#7E8B85] tabular-nums">
            {activeHabits.length > 0
              ? `${pulse.weekRangeLabel} · ${pulse.todayDone}/${pulse.todayTotal} today · ${pulse.weekRate}% this week · ${pulse.bestStreak}d best streak`
              : `${weekRangeLabel} · Daily & weekly consistency tracker`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex items-center rounded-lg border border-border bg-card p-0.5">
            <button
              type="button"
              onClick={() => setWeekAnchorKey((k) => addDays(k, -7))}
              aria-label="Previous week"
              className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setWeekAnchorKey(todayKey)}
              className="px-2.5 text-xs font-medium text-foreground transition-colors hover:text-[#d97e5a] cursor-pointer"
            >
              This Week
            </button>
            <button
              type="button"
              onClick={() => setWeekAnchorKey((k) => addDays(k, 7))}
              aria-label="Next week"
              className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {archivedCount > 0 ? (
            <Button
              type="button"
              size="sm"
              variant={showArchived ? 'subtle' : 'outline'}
              onClick={() => setShowArchived(!showArchived)}
            >
              <Archive className="h-3.5 w-3.5" />
              <span>
                {showArchived ? 'Active' : `Archived (${archivedCount})`}
              </span>
            </Button>
          ) : null}

          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#d97e5a] px-3 text-xs font-semibold text-[#0A0E0C] shadow-sm transition-colors hover:bg-[#e18c6a] cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5 stroke-[2.25]" aria-hidden="true" />
            <span>New Habit</span>
          </button>
        </div>
      </header>

      {visibleHabits.length === 0 ? (
        <EmptyState
          icon={Repeat}
          title={showArchived ? 'No archived habits' : 'No habits yet'}
          description={
            showArchived
              ? 'Archived habits appear here so your past streaks stay intact.'
              : 'Create a daily or weekday ritual and track your consistency cleanly.'
          }
          action={
            showArchived ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShowArchived(false)}
              >
                Back to Active Habits
              </Button>
            ) : (
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#d97e5a] px-3 text-xs font-semibold text-[#0A0E0C] transition-colors hover:bg-[#e18c6a] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5 stroke-[2.25]" aria-hidden="true" />
                <span>Create first habit</span>
              </button>
            )
          }
        />
      ) : (
        <div
          className="grid grid-cols-1 gap-4 2xl:grid-cols-2"
          data-testid="habits-matrix"
        >
          {visibleHabits.map((habit) => (
            <HabitFocusCard
              key={habit.id}
              habit={habit}
              completedSet={completedMap.get(habit.id) ?? EMPTY_COMPLETED_DATES}
              weekKeys={weekKeys}
              matrixColumns={matrixColumns}
              todayKey={todayKey}
              onToggleCompletion={toggleCompletion}
              onEdit={handleEditHabit}
              onToggleArchive={toggleArchiveHabit}
              onDelete={deleteHabit}
            />
          ))}
        </div>
      )}

      <HabitEditorDialog
        open={editorOpen}
        habit={editingHabit}
        onSave={async (payload) => {
          if (editingHabit) {
            await updateHabit(editingHabit.id, payload);
          } else {
            await createHabit(payload);
          }
        }}
        onToggleArchive={async (id) => {
          await toggleArchiveHabit(id);
        }}
        onDelete={deleteHabit}
        onClose={closeEditor}
      />
    </div>
  );
}
