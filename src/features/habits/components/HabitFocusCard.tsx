import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Check,
  MoreHorizontal,
  Pencil,
  Trash2,
} from 'lucide-react';
import { parseDateKeyToLocal } from '@/features/calendar/utils/calendarDateUtils';
import {
  calculateBestHabitStreak,
  calculateHabitConsistency,
  calculateHabitStreak,
  getHabitAccentMeta,
  getHabitCreatedDateKey,
  getHabitMatrixCellMeta,
  isHabitScheduledOnDate,
  WEEKDAY_LABELS_MON_FIRST,
} from '@/features/habits/utils/habitUtils';
import type { HabitRecord } from '@/services';
import { cn } from '@/utils/cn';

const ROW_DAY_LABELS = ['M', '', 'W', '', 'F', '', ''] as const;

export interface HabitFocusCardProps {
  habit: HabitRecord;
  completedSet: ReadonlySet<string>;
  weekKeys: readonly string[];
  matrixColumns: readonly (readonly string[])[];
  todayKey: string;
  onToggleCompletion: (habitId: string, dateKey: string) => Promise<unknown> | void;
  onEdit: (habit: HabitRecord) => void;
  onToggleArchive: (habitId: string) => Promise<unknown> | void;
  onDelete: (habitId: string) => Promise<unknown> | void;
}

/**
 * Self-contained two-zone Habit Focus Card pairing a selected-week Mon–Sun
 * interactive check-in strip and inline stats (left) with a 7×12 (84-day)
 * consistency matrix (right; stacked cleanly underneath on mobile).
 */
export const HabitFocusCard = memo(function HabitFocusCard({
  habit,
  completedSet,
  weekKeys,
  matrixColumns,
  todayKey,
  onToggleCompletion,
  onEdit,
  onToggleArchive,
  onDelete,
}: HabitFocusCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [hoveredTooltip, setHoveredTooltip] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) {
      setConfirmDelete(false);
      return;
    }

    const handlePointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
      }
    };

    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const accent = getHabitAccentMeta(habit.accentColor);
  const createdDateKey = useMemo(
    () => getHabitCreatedDateKey(habit, todayKey),
    [habit, todayKey],
  );
  const currentStreak = useMemo(
    () => calculateHabitStreak(habit, completedSet, todayKey),
    [habit, completedSet, todayKey],
  );
  const bestStreak = useMemo(
    () => calculateBestHabitStreak(habit, completedSet, todayKey),
    [habit, completedSet, todayKey],
  );
  const consistency = useMemo(
    () => calculateHabitConsistency(habit, completedSet, todayKey),
    [habit, completedSet, todayKey],
  );

  return (
    <article
      data-testid={`habit-focus-card-${habit.id}`}
      className="rounded-xl border border-border bg-card p-4 transition-colors duration-150 hover:border-border/90 [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210] [.forest_&]:hover:border-[#2C3732] sm:p-5"
    >
      <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between md:gap-8">
        {/* Left Zone: Title + Tag + Menu / Mon–Sun Check-In / Inline Stats */}
        <div className="min-w-0 flex-1 space-y-4">
          {/* Top Row */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <span
                className={cn(
                  'h-2.5 w-2.5 shrink-0 rounded-full',
                  accent.dotClass,
                )}
                aria-hidden="true"
              />
              <button
                type="button"
                onClick={() => onEdit(habit)}
                className="min-w-0 flex-1 truncate text-left font-['Plus_Jakarta_Sans',sans-serif] text-base font-medium tracking-[-0.015em] text-foreground [.forest_&]:text-[#E4E8E6] hover:underline cursor-pointer"
              >
                {habit.title.trim() || 'Untitled habit'}
              </button>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <span className="shrink-0 rounded-md border border-border/80 bg-muted/40 px-2 py-0.5 text-[10px] font-medium text-muted-foreground [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#131A17] [.forest_&]:text-[#8E9B95]">
                {habit.category}
              </span>

              {/* ... Action Menu (Edit / Archive / Delete) */}
              <div className="relative shrink-0" ref={menuRef}>
              <button
                type="button"
                onClick={() => setMenuOpen((prev) => !prev)}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                aria-label={`Actions for ${habit.title}`}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
              >
                <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
              </button>

              {menuOpen ? (
                <div
                  role="menu"
                  aria-label={`${habit.title} actions`}
                  className="absolute right-0 top-8 z-30 w-40 rounded-lg border border-border bg-popover p-1 shadow-lg [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#111614]"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onEdit(habit);
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-foreground transition-colors hover:bg-accent cursor-pointer"
                  >
                    <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
                    <span>Edit</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      void onToggleArchive(habit.id);
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-foreground transition-colors hover:bg-accent cursor-pointer"
                  >
                    <Archive className="h-3.5 w-3.5 text-muted-foreground" />
                    <span>{habit.isArchived ? 'Unarchive' : 'Archive'}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      if (!confirmDelete) {
                        setConfirmDelete(true);
                        return;
                      }
                      setMenuOpen(false);
                      void onDelete(habit.id);
                    }}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer',
                      confirmDelete
                        ? 'bg-destructive/15 font-medium text-destructive'
                        : 'text-destructive/85 hover:bg-destructive/10 hover:text-destructive',
                    )}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>{confirmDelete ? 'Confirm delete' : 'Delete'}</span>
                  </button>
                </div>
              ) : null}
              </div>
            </div>
          </div>

          {habit.description ? (
            <p className="truncate text-xs text-muted-foreground [.forest_&]:text-[#7E8B85]">
              {habit.description}
            </p>
          ) : null}

          {/* Middle Row: Mon–Sun Circular Check-in Strip */}
          <div className="grid w-full max-w-[420px] grid-cols-7 gap-1.5 sm:gap-2.5 md:gap-3">
            {weekKeys.map((dateKey, idx) => {
              const isDone = completedSet.has(dateKey);
              const scheduled = isHabitScheduledOnDate(habit, dateKey);
              const isToday = dateKey === todayKey;
              const dayNum = parseDateKeyToLocal(dateKey).getDate();
              const dayLabel =
                WEEKDAY_LABELS_MON_FIRST[idx]?.label ?? dateKey;

              return (
                <div
                  key={dateKey}
                  className="flex flex-col items-center gap-1.5"
                >
                  <div
                    className={cn(
                      'flex flex-col items-center leading-tight',
                      isToday
                        ? 'font-semibold text-[#d97e5a]'
                        : 'text-muted-foreground',
                    )}
                  >
                    <span className="text-[9px] uppercase tracking-wider">
                      {dayLabel}
                    </span>
                    <span className="mt-0.5 text-[11px] tabular-nums">
                      {dayNum}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => void onToggleCompletion(habit.id, dateKey)}
                    aria-pressed={isDone}
                    aria-label={`${habit.title} on ${dateKey}`}
                    title={`${dateKey}${!scheduled ? ' · Rest day' : isDone ? ' · Completed' : ''}`}
                    className={cn(
                      'flex h-[34px] w-[34px] sm:h-9 sm:w-9 items-center justify-center rounded-full border transition-all cursor-pointer',
                      isDone
                        ? 'border-[#6fa38c] bg-[#4f7766]/35 text-[#b5dfd0] hover:bg-[#4f7766]/50'
                        : isToday
                          ? 'border-[#d97e5a]/80 bg-[#d97e5a]/10 hover:bg-[#d97e5a]/20'
                          : scheduled
                            ? 'border-border bg-background/60 hover:border-[#6fa38c]/60 [.forest_&]:border-[#26312C] [.forest_&]:bg-[#111614]'
                            : 'border-dashed border-border/50 bg-transparent opacity-45 hover:opacity-80',
                    )}
                  >
                    {isDone ? (
                      <Check
                        className="h-3.5 w-3.5 stroke-[2.5]"
                        aria-hidden="true"
                      />
                    ) : isToday ? (
                      <span className="h-1.5 w-1.5 rounded-full bg-[#d97e5a]" />
                    ) : null}
                  </button>
                </div>
              );
            })}
          </div>

          {/* Bottom Row: Clean Horizontal Stats Row */}
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-x-4 gap-y-1.5 pt-0.5 text-xs">
            <div className="inline-flex items-baseline gap-1 whitespace-nowrap">
              <span className="text-muted-foreground">
                Current Streak:
              </span>
              <span className="font-semibold tabular-nums text-foreground">
                {currentStreak}d
              </span>
            </div>

            <div className="inline-flex items-baseline gap-1 whitespace-nowrap">
              <span className="text-muted-foreground">
                Best Streak:
              </span>
              <span className="font-semibold tabular-nums text-foreground">
                {bestStreak}d
              </span>
            </div>

            <div className="inline-flex items-baseline gap-1 whitespace-nowrap">
              <span className="text-muted-foreground">
                Consistency:
              </span>
              <span className="font-semibold tabular-nums text-foreground">
                {consistency.percentage}%{' '}
                <span className="font-normal text-muted-foreground">
                  ({consistency.completed}/{consistency.scheduled}d)
                </span>
              </span>
            </div>
          </div>
        </div>

        {/* Right Zone: 7-Row × 12-Week (84-Day) Consistency Matrix */}
        <div
          className="shrink-0 border-t border-border/60 pt-3.5 [.forest_&]:border-[#1E2623] md:border-t-0 md:border-l md:pt-0 md:pl-7"
          data-testid={`habit-matrix-12w-${habit.id}`}
        >
          <div className="mb-2 flex min-h-[14px] items-center justify-between gap-2 text-[10px] text-muted-foreground">
            <span className="truncate tabular-nums">
              {hoveredTooltip ?? 'Last 12 weeks'}
            </span>
          </div>

          <div className="flex items-center">
            <div
              className="grid shrink-0 grid-rows-7 gap-[3px] pr-1.5 text-[9px] font-medium leading-none text-muted-foreground/70 select-none"
              aria-hidden="true"
            >
              {ROW_DAY_LABELS.map((lbl, idx) => (
                <span
                  key={idx}
                  className="flex h-[9px] items-center justify-end sm:h-[10px]"
                >
                  {lbl}
                </span>
              ))}
            </div>

            <div className="overflow-x-auto no-scrollbar">
              <div className="grid grid-flow-col grid-rows-7 gap-[3px]">
                {matrixColumns.map((weekCol) =>
                  weekCol.map((dateKey) => {
                    const meta = getHabitMatrixCellMeta(
                      habit,
                      dateKey,
                      createdDateKey,
                      completedSet,
                      todayKey,
                    );
                    const canToggle = dateKey <= todayKey;

                    return (
                      <button
                        key={dateKey}
                        type="button"
                        disabled={!canToggle}
                        onClick={() => {
                          if (canToggle) {
                            void onToggleCompletion(habit.id, dateKey);
                          }
                        }}
                        onMouseEnter={() => setHoveredTooltip(meta.tooltip)}
                        onMouseLeave={() => setHoveredTooltip(null)}
                        onFocus={() => setHoveredTooltip(meta.tooltip)}
                        onBlur={() => setHoveredTooltip(null)}
                        title={meta.tooltip}
                        aria-label={`${habit.title} · ${meta.tooltip}`}
                        data-state={meta.state}
                        className={cn(
                          'h-[9px] w-[9px] rounded-[2.5px] border transition-colors sm:h-[10px] sm:w-[10px]',
                          meta.state === 'completed'
                            ? 'border-[#4f7766] bg-[#6fa38c] hover:brightness-110'
                            : meta.state === 'missed'
                              ? 'border-border/80 bg-muted/40 hover:border-[#6fa38c]/65 [.forest_&]:border-[#26312C] [.forest_&]:bg-[#141B18]'
                              : 'border-transparent bg-foreground/20 opacity-25',
                          canToggle ? 'cursor-pointer' : 'cursor-default',
                        )}
                      />
                    );
                  }),
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </article>
  );
});
