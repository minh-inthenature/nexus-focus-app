import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Archive,
  Check,
  Flame,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { parseDateKeyToLocal } from '@/features/calendar/utils/calendarDateUtils';
import {
  buildHabitCompletedSetMap,
  calculateBestHabitStreak,
  calculateHabitStreak,
  getAvailableHabitCategories,
  getHabitAccentMeta,
  HABIT_ACCENT_OPTIONS,
  HABIT_FREQUENCIES,
  WEEKDAY_LABELS_MON_FIRST,
} from '@/features/habits/utils/habitUtils';
import { useHabitsStore } from '@/features/habits/stores/useHabitsStore';
import type {
  HabitAccentColor,
  HabitCategory,
  HabitFrequency,
  HabitRecord,
} from '@/services';
import { cn } from '@/utils/cn';

export interface MobileHabitSheetProps {
  open: boolean;
  habit: HabitRecord | null;
  selectedDateKey?: string;
  onClose: () => void;
}

const WEEK_HEADER_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as const;

function parseDateKeyLocal(dateKey: string): Date {
  return parseDateKeyToLocal(dateKey);
}

function toDateKeyLocal(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function buildRecent28Days(todayKey: string): Array<{
  dateKey: string;
  dayNum: number;
  isFuture: boolean;
  isToday: boolean;
}> {
  const today = parseDateKeyLocal(todayKey);
  const mondayOffset = (today.getDay() + 6) % 7;
  const currentMonday = new Date(today);
  currentMonday.setDate(today.getDate() - mondayOffset);

  const gridStart = new Date(currentMonday);
  gridStart.setDate(currentMonday.getDate() - 21);

  return Array.from({ length: 28 }, (_, index) => {
    const day = new Date(gridStart);
    day.setDate(gridStart.getDate() + index);
    const dateKey = toDateKeyLocal(day);
    return {
      dateKey,
      dayNum: day.getDate(),
      isFuture: dateKey > todayKey,
      isToday: dateKey === todayKey,
    };
  });
}

function formatReadableDate(dateKey: string): string {
  return parseDateKeyLocal(dateKey).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

/**
 * Mobile bottom sheet for viewing habit progress/history, toggling specific dates,
 * and editing or creating habits with custom categories and notes.
 */
export function MobileHabitSheet({
  open,
  habit,
  selectedDateKey,
  onClose,
}: MobileHabitSheetProps) {
  const habits = useHabitsStore((s) => s.habits);
  const logs = useHabitsStore((s) => s.logs);
  const createHabit = useHabitsStore((s) => s.createHabit);
  const updateHabit = useHabitsStore((s) => s.updateHabit);
  const toggleArchiveHabit = useHabitsStore((s) => s.toggleArchiveHabit);
  const deleteHabit = useHabitsStore((s) => s.deleteHabit);
  const toggleCompletion = useHabitsStore((s) => s.toggleCompletion);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<HabitCategory>('Personal');
  const [frequency, setFrequency] = useState<HabitFrequency>('daily');
  const [targetDays, setTargetDays] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);
  const [accentColor, setAccentColor] = useState<HabitAccentColor>('sage');
  const [addingTag, setAddingTag] = useState(false);
  const [customTagInput, setCustomTagInput] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const todayKey = toDateKeyLocal(new Date());
  const activeDateKey = selectedDateKey ?? todayKey;

  useEffect(() => {
    if (!open) return;
    setConfirmDelete(false);
    setErrorMsg(null);
    setAddingTag(false);
    setCustomTagInput('');
    if (habit) {
      setTitle(habit.title);
      setDescription(habit.description ?? '');
      setCategory(habit.category);
      setFrequency(habit.frequency);
      setTargetDays([...habit.targetDays]);
      setAccentColor(habit.accentColor);
    } else {
      setTitle('');
      setDescription('');
      setCategory('Personal');
      setFrequency('daily');
      setTargetDays([0, 1, 2, 3, 4, 5, 6]);
      setAccentColor('sage');
    }
  }, [open, habit?.id]);

  const availableCategories = useMemo(() => {
    const base = getAvailableHabitCategories(habits);
    if (category && !base.includes(category)) {
      return [...base, category];
    }
    return base;
  }, [habits, category]);

  const completedSet = useMemo(() => {
    if (!habit) return new Set<string>();
    const map = buildHabitCompletedSetMap(logs);
    return map.get(habit.id) ?? new Set<string>();
  }, [habit, logs]);

  const currentStreak = useMemo(() => {
    if (!habit) return 0;
    return calculateHabitStreak(habit, completedSet, todayKey);
  }, [habit, completedSet, todayKey]);

  const bestStreak = useMemo(() => {
    if (!habit) return 0;
    return calculateBestHabitStreak(habit, completedSet, todayKey);
  }, [habit, completedSet, todayKey]);

  const gridDays = useMemo(() => buildRecent28Days(todayKey), [todayKey]);

  const completedIn28Count = useMemo(
    () => gridDays.filter((d) => !d.isFuture && completedSet.has(d.dateKey)).length,
    [gridDays, completedSet],
  );

  if (!open) return null;

  const isCompletedOnActiveDate = habit ? completedSet.has(activeDateKey) : false;
  const accentMeta = getHabitAccentMeta(accentColor);

  const handleFrequencyChange = (next: HabitFrequency) => {
    setFrequency(next);
    if (next === 'daily') setTargetDays([0, 1, 2, 3, 4, 5, 6]);
    else if (next === 'weekdays') setTargetDays([1, 2, 3, 4, 5]);
    else if (targetDays.length === 0 || targetDays.length === 7) {
      setTargetDays([1, 3, 5]);
    }
  };

  const toggleDay = (dayIdx: number) => {
    setTargetDays((prev) =>
      prev.includes(dayIdx)
        ? prev.filter((d) => d !== dayIdx)
        : [...prev, dayIdx],
    );
  };

  const handleAddCustomTag = () => {
    const trimmed = customTagInput.trim();
    if (!trimmed) {
      setAddingTag(false);
      return;
    }
    setCategory(trimmed);
    setCustomTagInput('');
    setAddingTag(false);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      setErrorMsg('Habit name is required.');
      return;
    }
    if (frequency === 'custom_days' && targetDays.length === 0) {
      setErrorMsg('Select at least one target day.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const normalizedDescription = description.trim();
      if (habit) {
        await updateHabit(habit.id, {
          title: trimmed,
          description: normalizedDescription,
          category,
          frequency,
          targetDays,
          accentColor,
        });
      } else {
        await createHabit({
          title: trimmed,
          description: normalizedDescription,
          category,
          frequency,
          targetDays,
          accentColor,
        });
      }
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save habit.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col justify-end bg-black/60 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={habit ? `Habit details: ${habit.title}` : 'New Habit'}
        data-testid="mobile-habit-sheet"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90vh] overflow-y-auto rounded-t-2xl border-t border-[#1E2623] bg-[#0D1210] px-4 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
      >
        <div className="mx-auto mb-3 h-1 w-9 rounded-full bg-[#2A332E]" />

        {/* Header */}
        <div className="flex items-start justify-between gap-2 pb-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span
                className={cn('h-2.5 w-2.5 shrink-0 rounded-full', accentMeta.dotClass)}
                aria-hidden="true"
              />
              <h2 className="truncate text-base font-semibold text-[#E4E8E6]">
                {habit ? habit.title : 'New Habit'}
              </h2>
            </div>
            {habit ? (
              <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[#7E8B85]">
                <span className="rounded-md border border-[#1E2623] bg-[#131A17] px-2 py-0.5 text-[10px] font-medium text-[#9DB0A8]">
                  {habit.category}
                </span>
                <span className="inline-flex items-center gap-1 text-[#8AB8A3]">
                  <Flame className="h-3 w-3" />
                  <span>{currentStreak}d streak</span>
                </span>
                <span>Best {bestStreak}d</span>
              </div>
            ) : (
              <p className="mt-0.5 text-xs text-[#7E8B85]">
                Daily or weekly ritual synced across devices.
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close habit sheet"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#7E8B85] active:bg-[#18221E]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Detail Quick Toggle + 28-Day Completion History (Edit Mode only) */}
        {habit ? (
          <div className="mb-4 space-y-3 border-b border-[#1E2623] pb-4">
            <button
              type="button"
              data-testid="mobile-habit-sheet-toggle"
              onClick={() => void toggleCompletion(habit.id, activeDateKey)}
              className={cn(
                'flex w-full items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-medium transition-colors',
                isCompletedOnActiveDate
                  ? 'border-[#6FA38C] bg-[#4F7766] text-white active:bg-[#446758]'
                  : 'border-[#2B3D35] bg-[#131A17] text-[#8AB8A3] active:bg-[#19241F]',
              )}
            >
              <Check className="h-4 w-4 stroke-[2.5]" />
              <span>
                {isCompletedOnActiveDate
                  ? `Completed${activeDateKey === todayKey ? '' : ` · ${formatReadableDate(activeDateKey)}`} (Undo)`
                  : `Mark as Done${activeDateKey === todayKey ? '' : ` · ${formatReadableDate(activeDateKey)}`}`}
              </span>
            </button>

            <div className="rounded-xl border border-[#1E2623] bg-[#0A0E0C] p-3">
              <div className="mb-2 flex items-center justify-between text-[11px]">
                <span className="font-medium text-[#9DB0A8]">
                  Recent History (4 Weeks)
                </span>
                <span className="tabular-nums text-[#7E8B85]">
                  {completedIn28Count}/28 days
                </span>
              </div>

              <div className="mb-1 grid grid-cols-7 gap-1.5 text-center text-[10px] font-medium text-[#6E7D76]">
                {WEEK_HEADER_LETTERS.map((letter, idx) => (
                  <span key={`${letter}-${idx}`}>{letter}</span>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-1.5">
                {gridDays.map((day) => {
                  const done = completedSet.has(day.dateKey);
                  const isActive = day.dateKey === activeDateKey;
                  return (
                    <button
                      key={day.dateKey}
                      type="button"
                      disabled={day.isFuture}
                      data-testid={`habit-history-day-${day.dateKey}`}
                      onClick={() => void toggleCompletion(habit.id, day.dateKey)}
                      aria-label={`${formatReadableDate(day.dateKey)} ${done ? 'completed' : 'not completed'}`}
                      aria-pressed={done}
                      className={cn(
                        'flex h-8 items-center justify-center rounded-lg border text-[11px] font-medium tabular-nums transition-colors',
                        day.isFuture
                          ? 'cursor-not-allowed border-[#161C19] bg-[#0B0F0D] text-[#3B443F]'
                          : done
                            ? 'border-[#6FA38C] bg-[#4F7766]/90 text-[#F4F7F5] active:bg-[#446758]'
                            : 'border-[#1E2623] bg-[#111614] text-[#8E9B95] active:bg-[#19221E]',
                        isActive && 'ring-1 ring-[#D97757]',
                        !isActive && day.isToday && !done && 'border-[#4F7766]',
                      )}
                    >
                      {day.dayNum}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ) : null}

        {/* Edit / Create Form */}
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          {errorMsg ? (
            <p
              role="alert"
              className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200"
            >
              {errorMsg}
            </p>
          ) : null}

          <div className="space-y-1.5">
            <label
              htmlFor="mobile-habit-title"
              className="text-xs font-medium text-[#7E8B85]"
            >
              Habit name
            </label>
            <input
              id="mobile-habit-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Deep Work, Read 20 pages, Run"
              className="h-10 w-full rounded-xl border border-[#1E2623] bg-[#0A0E0C] px-3 text-sm text-[#E4E8E6] outline-none placeholder:text-[#5F6D66] focus:border-[#6E9E88]"
            />
          </div>

          <div className="space-y-1.5">
            <span className="text-xs font-medium text-[#7E8B85]">Category</span>
            <div className="flex flex-wrap gap-1.5">
              {availableCategories.map((cat) => {
                const active = category === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    className={cn(
                      'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                      active
                        ? 'border-[#6E9E88] bg-[#6E9E88]/15 text-[#8AB8A3]'
                        : 'border-[#1E2623] bg-[#0A0E0C] text-[#7E8B85]',
                    )}
                  >
                    {cat}
                  </button>
                );
              })}
              {!addingTag ? (
                <button
                  type="button"
                  onClick={() => setAddingTag(true)}
                  className="inline-flex items-center gap-1 rounded-full border border-dashed border-[#2C3833] bg-[#0A0E0C] px-2.5 py-1 text-xs font-medium text-[#8AB8A3] active:bg-[#161D1A]"
                >
                  <Plus className="h-3 w-3" />
                  <span>New tag</span>
                </button>
              ) : null}
            </div>

            {addingTag ? (
              <div className="mt-1.5 flex items-center gap-2">
                <input
                  type="text"
                  value={customTagInput}
                  onChange={(e) => setCustomTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddCustomTag();
                    }
                  }}
                  placeholder="Custom category name..."
                  autoFocus
                  className="h-8 min-w-0 flex-1 rounded-lg border border-[#1E2623] bg-[#0A0E0C] px-2.5 text-xs text-[#E4E8E6] outline-none focus:border-[#6E9E88]"
                />
                <button
                  type="button"
                  onClick={handleAddCustomTag}
                  className="rounded-lg border border-[#6E9E88]/60 bg-[#131D19] px-2.5 py-1.5 text-xs font-medium text-[#8AB8A3]"
                >
                  Add
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAddingTag(false);
                    setCustomTagInput('');
                  }}
                  className="rounded-lg px-2 py-1.5 text-xs text-[#7E8B85]"
                >
                  Cancel
                </button>
              </div>
            ) : null}
          </div>

          <div className="space-y-2">
            <span className="text-xs font-medium text-[#7E8B85]">Schedule</span>
            <div className="grid grid-cols-3 gap-1 rounded-xl border border-[#1E2623] bg-[#0A0E0C] p-1">
              {HABIT_FREQUENCIES.map((freq) => {
                const active = frequency === freq.id;
                return (
                  <button
                    key={freq.id}
                    type="button"
                    onClick={() => handleFrequencyChange(freq.id)}
                    className={cn(
                      'rounded-lg py-1.5 text-xs font-medium transition-colors',
                      active
                        ? 'bg-[#18221E] text-[#E4E8E6]'
                        : 'text-[#7E8B85]',
                    )}
                  >
                    {freq.label}
                  </button>
                );
              })}
            </div>

            {frequency === 'custom_days' ? (
              <div className="flex items-center justify-between gap-1 pt-0.5">
                {WEEKDAY_LABELS_MON_FIRST.map((day) => {
                  const selected = targetDays.includes(day.dayIndex);
                  return (
                    <button
                      key={day.dayIndex}
                      type="button"
                      onClick={() => toggleDay(day.dayIndex)}
                      className={cn(
                        'flex h-8 w-9 items-center justify-center rounded-lg border text-xs font-medium',
                        selected
                          ? 'border-[#6E9E88] bg-[#6E9E88]/15 text-[#8AB8A3]'
                          : 'border-[#1E2623] bg-[#0A0E0C] text-[#7E8B85]',
                      )}
                    >
                      {day.label}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="mobile-habit-description"
              className="text-xs font-medium text-[#7E8B85]"
            >
              Notes / Cue (optional)
            </label>
            <textarea
              id="mobile-habit-description"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional cue, routine detail, or reminder..."
              className="w-full resize-none rounded-xl border border-[#1E2623] bg-[#0A0E0C] px-3 py-2 text-xs text-[#E4E8E6] outline-none placeholder:text-[#5F6D66] focus:border-[#6E9E88]"
            />
          </div>

          <div className="space-y-1.5">
            <span className="text-xs font-medium text-[#7E8B85]">Color</span>
            <div className="flex items-center gap-3">
              {HABIT_ACCENT_OPTIONS.map((opt) => {
                const selected = accentColor === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setAccentColor(opt.id)}
                    aria-label={opt.label}
                    className={cn(
                      'flex h-8 w-8 items-center justify-center rounded-full border transition-transform',
                      selected
                        ? 'scale-105 border-[#E4E8E6] ring-2 ring-[#6E9E88]/40'
                        : 'border-[#1E2623]',
                    )}
                  >
                    <span className={cn('h-4 w-4 rounded-full', opt.dotClass)} />
                  </button>
                );
              })}
            </div>
          </div>

          {confirmDelete && habit ? (
            <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-xs">
              <p className="font-medium text-[#E4E8E6]">
                Delete &ldquo;{habit.title}&rdquo; and all check-ins?
              </p>
              <div className="mt-2.5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="rounded-lg px-3 py-1.5 text-xs text-[#9DB0A8]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={async () => {
                    setSubmitting(true);
                    try {
                      await deleteHabit(habit.id);
                      onClose();
                    } finally {
                      setSubmitting(false);
                    }
                  }}
                  className="rounded-lg bg-red-500/90 px-3 py-1.5 text-xs font-medium text-white"
                >
                  Confirm Delete
                </button>
              </div>
            </div>
          ) : null}

          <div className="flex items-center justify-between gap-2 border-t border-[#1E2623] pt-3">
            {habit ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={async () => {
                    setSubmitting(true);
                    try {
                      await toggleArchiveHabit(habit.id);
                      onClose();
                    } finally {
                      setSubmitting(false);
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-2 text-xs text-[#7E8B85] active:bg-[#161D1A]"
                >
                  <Archive className="h-3.5 w-3.5" />
                  <span>{habit.isArchived ? 'Restore' : 'Archive'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-2 text-xs text-[#7E8B85] active:bg-[#161D1A] active:text-red-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Delete</span>
                </button>
              </div>
            ) : (
              <div />
            )}

            <button
              type="submit"
              disabled={submitting}
              className="rounded-xl bg-[#d97757] px-4 py-2 text-xs font-medium text-white active:bg-[#c56749] disabled:opacity-50"
            >
              {habit ? 'Save Changes' : 'Create Habit'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
