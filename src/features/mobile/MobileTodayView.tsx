import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  GraduationCap,
  Repeat,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useCalendarStore } from '@/features/calendar/stores/useCalendarStore';
import { getTodayDateKey } from '@/features/calendar/utils/calendarDateUtils';
import { EditorialGreeting } from '@/features/dashboard/components/EditorialGreeting';
import { RecentNotesGrid } from '@/features/dashboard/components/RecentNotesGrid';
import { TodayFocusCard } from '@/features/dashboard/components/TodayFocusCard';
import { TodayScheduleTimeline } from '@/features/dashboard/components/TodayScheduleTimeline';
import {
  selectRecentNotes,
  selectTodayFocusGroups,
  selectTodaysEvents,
  selectUpcomingEvents,
} from '@/features/dashboard/utils/dashboardSelectors';
import {
  buildStatusSummary,
  getGreetingName,
} from '@/features/dashboard/utils/editorialGreeting';
import { FocusActiveStatusBanner } from '@/features/focus/components/FocusActiveStatusBanner';
import { useFocusStore } from '@/features/focus/stores/useFocusStore';
import { formatFocusedToday } from '@/features/focus/utils/focusUtils';
import { useHabitsStore } from '@/features/habits/stores/useHabitsStore';
import {
  buildHabitCompletedSetMap,
  getHabitAccentMeta,
  isHabitScheduledOnDate,
} from '@/features/habits/utils/habitUtils';
import { useNotesStore } from '@/features/notes/stores/useNotesStore';
import {
  getSkillColorMeta,
  getSkillIcon,
} from '@/features/skills/skillVisuals';
import {
  computeSkillProgress,
  useSkillStore,
} from '@/features/skills/useSkillStore';
import { useTasksStore } from '@/features/tasks/stores/useTasksStore';
import { buildFolderPathMap } from '@/services';
import { useAuthStore } from '@/stores/useAuthStore';
import { formatEditorialDate } from '@/utils/date';
import { cn } from '@/utils/cn';
import { MobileTaskEditSheet } from './MobileTaskEditSheet';

export interface MobileTodayViewProps {
  /** Opens the note inside the mobile editor (falls back to routing). */
  onOpenNote?: (noteId: string) => void;
}

/**
 * Mobile Home: the same editorial greeting and three-section flow as desktop
 * (Today's Focus → Today's Schedule → Recent Notes), with the compact habits
 * pill and skills progress strip preserved for thumb-first use.
 */
export function MobileTodayView({ onOpenNote }: MobileTodayViewProps) {
  const navigate = useNavigate();

  const events = useCalendarStore((state) => state.events);
  const calendarInitialized = useCalendarStore((state) => state.initialized);
  const initializeCalendar = useCalendarStore((state) => state.initialize);

  const tasks = useTasksStore((state) => state.tasks);
  const tasksInitialized = useTasksStore((state) => state.initialized);
  const initializeTasks = useTasksStore((state) => state.initialize);
  const toggleCompleted = useTasksStore((state) => state.toggleCompleted);
  const createTask = useTasksStore((state) => state.createTask);

  const notes = useNotesStore((state) => state.notes);
  const folders = useNotesStore((state) => state.folders);
  const notesInitialized = useNotesStore((state) => state.initialized);
  const initializeNotes = useNotesStore((state) => state.initialize);

  const focusSessions = useFocusStore((state) => state.sessions);
  const initializeFocus = useFocusStore((state) => state.initialize);

  const displayName = useAuthStore(
    (state) => state.session?.user.displayName ?? null,
  );

  const habits = useHabitsStore((state) => state.habits);
  const habitLogs = useHabitsStore((state) => state.logs);
  const habitsInitialized = useHabitsStore((state) => state.initialized);
  const initializeHabits = useHabitsStore((state) => state.initialize);
  const toggleHabitCompletion = useHabitsStore((state) => state.toggleCompletion);

  const skills = useSkillStore((state) => state.skills);
  const skillTopics = useSkillStore((state) => state.topics);
  const skillsInitialized = useSkillStore((state) => state.initialized);
  const loadSkills = useSkillStore((state) => state.loadSkills);

  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [habitsExpanded, setHabitsExpanded] = useState(false);

  useEffect(() => {
    if (!calendarInitialized) void initializeCalendar();
  }, [calendarInitialized, initializeCalendar]);

  useEffect(() => {
    if (!tasksInitialized) void initializeTasks();
  }, [tasksInitialized, initializeTasks]);

  useEffect(() => {
    if (!notesInitialized) void initializeNotes();
  }, [notesInitialized, initializeNotes]);

  useEffect(() => {
    void initializeFocus();
  }, [initializeFocus]);

  useEffect(() => {
    if (!habitsInitialized) void initializeHabits();
  }, [habitsInitialized, initializeHabits]);

  useEffect(() => {
    if (!skillsInitialized) void loadSkills();
  }, [skillsInitialized, loadSkills]);

  const now = new Date();
  const todayKey = getTodayDateKey();
  const greetingName = useMemo(() => getGreetingName(displayName), [displayName]);

  const habitCompletedMap = useMemo(
    () => buildHabitCompletedSetMap(habitLogs),
    [habitLogs],
  );
  const todayHabits = useMemo(
    () =>
      habits.filter(
        (habit) => !habit.isArchived && isHabitScheduledOnDate(habit, todayKey),
      ),
    [habits, todayKey],
  );
  const todayHabitsDone = useMemo(
    () =>
      todayHabits.filter((habit) =>
        habitCompletedMap.get(habit.id)?.has(todayKey),
      ).length,
    [todayHabits, habitCompletedMap, todayKey],
  );

  const focusGroups = useMemo(
    () => selectTodayFocusGroups(tasks, todayKey),
    [tasks, todayKey],
  );
  const todaysEvents = useMemo(
    () => selectTodaysEvents(events, todayKey),
    [events, todayKey],
  );
  const nextEvents = useMemo(
    () => selectUpcomingEvents(events, todayKey, 7, 2),
    [events, todayKey],
  );
  const recentNotes = useMemo(() => selectRecentNotes(notes, 4), [notes]);
  const folderPaths = useMemo(() => buildFolderPathMap(folders), [folders]);
  const focusedToday = useMemo(
    () => formatFocusedToday(focusSessions, todayKey),
    [focusSessions, todayKey],
  );

  const statusSummary = buildStatusSummary({
    dateLabel: formatEditorialDate(now),
    activeTaskCount: focusGroups.totalCount,
    todayEventCount: todaysEvents.length,
    focusedLabel: focusedToday,
  });

  const editingTask = useMemo(
    () =>
      editingTaskId
        ? tasks.find((task) => task.id === editingTaskId) ?? null
        : null,
    [tasks, editingTaskId],
  );

  return (
    <div className="forest space-y-7 px-4 py-5">
      <EditorialGreeting
        now={now}
        name={greetingName}
        summary={statusSummary}
        className="pt-1"
      />

      <FocusActiveStatusBanner showOpenButton compact />

      {/* Collapsible Today's Habits Progress Pill */}
      {todayHabits.length > 0 && (
        <section
          aria-label="Today's Habits"
          className="overflow-hidden rounded-xl border border-border bg-card"
        >
          <button
            type="button"
            onClick={() => setHabitsExpanded((previous) => !previous)}
            aria-expanded={habitsExpanded}
            className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left active:bg-accent"
          >
            <div className="flex min-w-0 items-center gap-2">
              <Repeat className="h-3.5 w-3.5 shrink-0 text-[#6E9E88]" />
              <span className="text-xs font-medium text-foreground">
                Today&apos;s Habits
              </span>
              <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-[10px] font-medium text-[#6E9E88] tabular-nums">
                {todayHabitsDone}/{todayHabits.length}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <div className="h-1.5 w-14 overflow-hidden rounded-full bg-border">
                <div
                  className="h-full rounded-full bg-[#6E9E88] transition-all"
                  style={{
                    width: `${
                      todayHabits.length > 0
                        ? Math.round(
                            (todayHabitsDone / todayHabits.length) * 100,
                          )
                        : 0
                    }%`,
                  }}
                />
              </div>
              {habitsExpanded ? (
                <ChevronUp className="h-3.5 w-3.5 text-muted-foreground" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
              )}
            </div>
          </button>

          {habitsExpanded && (
            <div className="divide-y divide-border border-t border-border">
              {todayHabits.map((habit) => {
                const isDone = Boolean(
                  habitCompletedMap.get(habit.id)?.has(todayKey),
                );
                const accent = getHabitAccentMeta(habit.accentColor);
                return (
                  <button
                    key={habit.id}
                    type="button"
                    onClick={() =>
                      void toggleHabitCompletion(habit.id, todayKey)
                    }
                    aria-pressed={isDone}
                    className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left active:bg-accent"
                  >
                    <span
                      className={cn(
                        'flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors',
                        isDone
                          ? accent.checkedCircleClass
                          : 'border-muted-foreground/40 bg-transparent',
                      )}
                    >
                      {isDone && <Check className="h-3 w-3 stroke-[2.5]" />}
                    </span>
                    <span
                      className={cn(
                        'min-w-0 flex-1 truncate text-xs font-medium',
                        isDone ? 'text-muted-foreground line-through' : 'text-foreground',
                      )}
                    >
                      {habit.title}
                    </span>
                    <span className="text-[10px] text-subtle-foreground">
                      {habit.category}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      )}

      <TodayFocusCard
        data={focusGroups}
        hasAnyTasks={tasks.length > 0}
        isMobile
        onToggleComplete={toggleCompleted}
        onOpenTask={(task) => setEditingTaskId(task.id)}
        onCreateTask={async (title) => {
          await createTask({ title, dueDate: todayKey, isBacklog: false });
        }}
      />

      <TodayScheduleTimeline
        todayKey={todayKey}
        todayEvents={todaysEvents}
        nextEvents={nextEvents}
        linkEvents={false}
        showCalendarLink={false}
      />

      <RecentNotesGrid
        notes={recentNotes}
        folderPaths={folderPaths}
        onOpenNote={
          onOpenNote ? (note) => onOpenNote(note.id) : undefined
        }
      />

      {/* Skills Progress Horizontal Card Strip */}
      {skills.length > 0 && (
        <section
          aria-label="Skills Progress"
          data-testid="mobile-today-skills-strip"
          className="space-y-2.5"
        >
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <GraduationCap className="h-3.5 w-3.5 text-[#6E9E88]" />
              Skills Progress
            </h2>
            <button
              type="button"
              onClick={() => navigate('/skills')}
              className="text-xs text-[#6E9E88] hover:underline"
            >
              All ({skills.length})
            </button>
          </div>

          <div className="no-scrollbar flex gap-2.5 overflow-x-auto pb-1">
            {skills.map((skill) => {
              const progress = computeSkillProgress(skillTopics, skill.id);
              const colorMeta = getSkillColorMeta(skill.color);
              const SkillIcon = getSkillIcon(skill.icon);
              return (
                <button
                  key={skill.id}
                  type="button"
                  onClick={() => navigate(`/skills/${skill.id}`)}
                  className="w-[152px] shrink-0 rounded-xl border border-border bg-card p-3 text-left active:bg-accent"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className={cn(
                        'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border',
                        colorMeta.iconClass,
                      )}
                    >
                      <SkillIcon className="h-3.5 w-3.5" />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-xs font-semibold text-foreground">
                      {skill.name}
                    </span>
                  </div>
                  <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className={cn(
                        'h-full rounded-full transition-all duration-300',
                        colorMeta.barClass,
                      )}
                      style={{ width: `${progress.percentage}%` }}
                    />
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-[10px] text-muted-foreground tabular-nums">
                    <span>
                      {progress.completed}/{progress.total}
                    </span>
                    <span className="font-semibold text-foreground">
                      {progress.percentage}%
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      <MobileTaskEditSheet
        task={editingTask}
        onClose={() => setEditingTaskId(null)}
      />
    </div>
  );
}
