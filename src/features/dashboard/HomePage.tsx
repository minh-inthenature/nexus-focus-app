import { useEffect, useMemo } from 'react';
import { AlertCircle } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { LoadingState } from '@/components/common/LoadingState';
import { useCalendarStore } from '@/features/calendar/stores/useCalendarStore';
import { FocusActiveStatusBanner } from '@/features/focus/components/FocusActiveStatusBanner';
import { useFocusStore } from '@/features/focus/stores/useFocusStore';
import { formatFocusedToday } from '@/features/focus/utils/focusUtils';
import { useNotesStore } from '@/features/notes/stores/useNotesStore';
import { useTasksStore } from '@/features/tasks/stores/useTasksStore';
import { getTodayDateString } from '@/features/tasks/utils/taskFilters';
import { buildFolderPathMap } from '@/services';
import { useAuthStore } from '@/stores/useAuthStore';
import { formatEditorialDate } from '@/utils/date';
import { DashboardCustomizePanel } from './components/DashboardCustomizePanel';
import { DashboardHeader } from './components/DashboardHeader';
import { RecentNotesGrid } from './components/RecentNotesGrid';
import { TodayFocusCard } from './components/TodayFocusCard';
import { TodayScheduleTimeline } from './components/TodayScheduleTimeline';
import { useDashboardStore } from './stores/useDashboardStore';
import {
  selectRecentNotes,
  selectTodayFocusGroups,
  selectTodaysEvents,
  selectUpcomingEvents,
} from './utils/dashboardSelectors';
import {
  buildStatusSummary,
  getGreetingName,
} from './utils/editorialGreeting';

/**
 * Editorial Home: a serif EN/DE/FR greeting over a quiet status line, followed
 * by Today's Focus, Today's Schedule, and the most recently edited notes.
 * Every panel derives live data from the local-first IndexedDB stores.
 */
export function HomePage() {
  const navigate = useNavigate();

  const notes = useNotesStore((state) => state.notes);
  const folders = useNotesStore((state) => state.folders);
  const notesInitialized = useNotesStore((state) => state.initialized);
  const notesLoading = useNotesStore((state) => state.loading);
  const notesError = useNotesStore((state) => state.saveError);
  const initializeNotes = useNotesStore((state) => state.initialize);
  const createNote = useNotesStore((state) => state.createNote);
  const openDailyNote = useNotesStore((state) => state.openDailyNote);

  const tasks = useTasksStore((state) => state.tasks);
  const tasksInitialized = useTasksStore((state) => state.initialized);
  const tasksLoading = useTasksStore((state) => state.loading);
  const tasksError = useTasksStore((state) => state.error);
  const initializeTasks = useTasksStore((state) => state.initialize);
  const toggleTaskCompleted = useTasksStore((state) => state.toggleCompleted);
  const createTask = useTasksStore((state) => state.createTask);
  const openCreateTaskModal = useTasksStore((state) => state.openCreateModal);

  const events = useCalendarStore((state) => state.events);
  const eventsInitialized = useCalendarStore((state) => state.initialized);
  const eventsLoading = useCalendarStore((state) => state.loading);
  const eventsError = useCalendarStore((state) => state.error);
  const initializeEvents = useCalendarStore((state) => state.initialize);
  const openCreateEventModal = useCalendarStore(
    (state) => state.openCreateModal,
  );

  const focusSessions = useFocusStore((state) => state.sessions);
  const initializeFocus = useFocusStore((state) => state.initialize);

  const displayName = useAuthStore(
    (state) => state.session?.user.displayName ?? null,
  );

  const {
    sectionOrder,
    hiddenSections,
    customizeOpen,
    setCustomizeOpen,
    toggleSectionVisibility,
    moveSection,
    resetLayout,
  } = useDashboardStore();

  useEffect(() => {
    void initializeNotes();
    void initializeTasks();
    void initializeEvents();
    void initializeFocus();
  }, [initializeNotes, initializeTasks, initializeEvents, initializeFocus]);

  const now = new Date();
  const todayKey = getTodayDateString(now);
  const greetingName = useMemo(() => getGreetingName(displayName), [displayName]);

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
  const recentNotes = useMemo(() => selectRecentNotes(notes, 6), [notes]);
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

  const combinedError = notesError || tasksError || eventsError;
  const coldLoading =
    (!notesInitialized && notesLoading) ||
    (!tasksInitialized && tasksLoading) ||
    (!eventsInitialized && eventsLoading);

  if (
    coldLoading &&
    !notesInitialized &&
    !tasksInitialized &&
    !eventsInitialized
  ) {
    return <LoadingState label="Loading workspace…" />;
  }

  const handleNewNote = () => {
    void createNote().then((created) => navigate(`/notes/${created.id}`));
  };

  const handleNewTask = () => {
    openCreateTaskModal();
    navigate('/tasks');
  };

  const handleNewEvent = () => {
    openCreateEventModal({ startDateKey: todayKey, endDateKey: todayKey });
    navigate('/calendar');
  };

  const handleDailyNote = () => {
    void openDailyNote().then((daily) => navigate(`/notes/${daily.id}`));
  };

  const handleQuickAddTask = async (title: string) => {
    await createTask({
      title,
      dueDate: todayKey,
      isBacklog: false,
    });
  };

  const visibleOrder = sectionOrder.filter(
    (id) => !hiddenSections.includes(id),
  );

  return (
    <div className="mx-auto w-full max-w-4xl space-y-8">
      <DashboardHeader
        now={now}
        name={greetingName}
        summary={statusSummary}
        customizeOpen={customizeOpen}
        onToggleCustomize={() => setCustomizeOpen(!customizeOpen)}
        onNewNote={handleNewNote}
        onNewTask={handleNewTask}
        onNewEvent={handleNewEvent}
        onOpenDailyNote={handleDailyNote}
      />

      <FocusActiveStatusBanner showOpenButton />

      {combinedError ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-[#D4846A]/35 bg-[#D4846A]/10 px-3.5 py-2.5 text-xs text-foreground"
        >
          <AlertCircle
            className="h-3.5 w-3.5 shrink-0 text-[#D4846A]"
            aria-hidden="true"
          />
          <span>{combinedError}</span>
        </div>
      ) : null}

      {customizeOpen ? (
        <DashboardCustomizePanel
          sectionOrder={sectionOrder}
          hiddenSections={hiddenSections}
          onToggleVisibility={toggleSectionVisibility}
          onMoveSection={moveSection}
          onReset={resetLayout}
        />
      ) : null}

      {visibleOrder.length === 0 ? (
        <div className="rounded-2xl border border-border bg-card px-6 py-10 text-center">
          <p className="text-sm font-medium text-foreground">
            Everything is tucked away
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Open Customize above to bring a section back into your day.
          </p>
        </div>
      ) : (
        <div className="space-y-8">
          {visibleOrder.map((sectionId) => {
            if (sectionId === 'tasks') {
              return (
                <TodayFocusCard
                  key="tasks"
                  data={focusGroups}
                  hasAnyTasks={tasks.length > 0}
                  onToggleComplete={toggleTaskCompleted}
                  onOpenTask={(task) => navigate(`/tasks?taskId=${task.id}`)}
                  onCreateTask={handleQuickAddTask}
                />
              );
            }

            if (sectionId === 'schedule') {
              return (
                <TodayScheduleTimeline
                  key="schedule"
                  todayKey={todayKey}
                  todayEvents={todaysEvents}
                  nextEvents={nextEvents}
                  onCreateEvent={handleNewEvent}
                />
              );
            }

            return (
              <RecentNotesGrid
                key="notes"
                notes={recentNotes}
                folderPaths={folderPaths}
                onCreateNote={handleNewNote}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}
