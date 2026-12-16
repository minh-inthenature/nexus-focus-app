import type { UpdateTaskPatch } from '@/services';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckSquare,
  GraduationCap,
  Loader2,
  Plus,
  X,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingState } from '@/components/common/LoadingState';
import { PageHeader } from '@/components/common/PageHeader';
import { Button } from '@/components/ui/button';
import { AndromedaIcon } from '@/features/ai-chat/components/AndromedaIcon';
import { useNotesStore } from '@/features/notes/stores/useNotesStore';
import { useSkillStore } from '@/features/skills/useSkillStore';
import { useKeyboardShortcut } from '@/hooks/useKeyboardShortcut';
import type { TaskStatus } from '@/services';
import { useAppStore } from '@/stores/useAppStore';
import {
  TaskBoardView,
  type BoardColumnId,
  type BoardLayoutPreset,
} from './components/TaskBoardView';
import { TaskEditorDialog } from './components/TaskEditorDialog';
import { TaskFiltersBar } from './components/TaskFiltersBar';
import { TaskListView } from './components/TaskListView';
import { TaskQuickAdd } from './components/TaskQuickAdd';
import { TaskScheduleView } from './components/TaskScheduleView';
import { useTasksStore } from './stores/useTasksStore';
import type { TaskFilterPreset } from './utils/taskFilters';
import {
  extractAllTaskCategories,
  extractAllTaskGroups,
  extractAllTaskTags,
  filterAndSortTasks,
  getTodayDateString,
  isTaskInBacklog,
  parseQuickAddTaskInput,
} from './utils/taskFilters';

const VALID_TASK_PRESETS: readonly TaskFilterPreset[] = [
  'active',
  'today',
  'upcoming',
  'overdue',
  'high_priority',
  'completed',
  'all',
  'backlog',
];

/**
 * Local-first Tasks Management workspace supporting List, Kanban Board, and
 * chronological Schedule views, note linking, and Supabase sync.
 */
export function TasksPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    tasks,
    initialized,
    loading,
    saveStatus,
    error,
    viewMode,
    groupBy,
    preset,
    statusFilter,
    priorityFilter,
    tagFilter,
    categoryFilter,
    searchQuery,
    sortBy,
    editorOpen,
    editingTaskId,
    prefillLinkedNoteIds,
    prefillGroup,
    prefillBacklog,
    initialize,
    setViewMode,
    setGroupBy,
    setPreset,
    setStatusFilter,
    setPriorityFilter,
    setTagFilter,
    setCategoryFilter,
    setSearchQuery,
    setSortBy,
    clearFilters,
    openCreateModal,
    openEditModal,
    closeEditor,
    createTask,
    updateTask,
    toggleCompleted,
    toggleStarred,
    deleteTask,
  } = useTasksStore();

  const notes = useNotesStore((state) => state.notes);
  const initializeNotes = useNotesStore((state) => state.initialize);
  const loadSkills = useSkillStore((state) => state.loadSkills);

  const [topicSyncPrompt, setTopicSyncPrompt] = useState<{
    topicId: string;
    topicTitle: string;
    skillName: string;
  } | null>(null);
  const topicPromptTimerRef = useRef<number | null>(null);
  const [boardLayout, setBoardLayout] = useState<BoardLayoutPreset>(() => {
    try {
      const saved = window.localStorage.getItem('nexus.tasks.boardLayout');
      if (saved === 'dock' || saved === 'grid2x2' || saved === 'columns4') {
        return saved;
      }
    } catch {
      // ignore storage errors
    }
    return 'dock';
  });

  const handleChangeBoardLayout = useCallback((nextLayout: BoardLayoutPreset) => {
    setBoardLayout(nextLayout);
    try {
      window.localStorage.setItem('nexus.tasks.boardLayout', nextLayout);
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    void initialize();
    void initializeNotes();
    void loadSkills();
  }, [initialize, initializeNotes, loadSkills]);

  useEffect(() => {
    return () => {
      if (topicPromptTimerRef.current !== null) {
        window.clearTimeout(topicPromptTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const presetParam = searchParams.get('preset');
    const taskIdParam = searchParams.get('taskId');
    let dirty = false;
    const next = new URLSearchParams(searchParams);

    if (
      presetParam &&
      VALID_TASK_PRESETS.includes(presetParam as TaskFilterPreset)
    ) {
      setPreset(presetParam as TaskFilterPreset);
      next.delete('preset');
      dirty = true;
    }

    if (taskIdParam && initialized) {
      if (tasks.some((t) => t.id === taskIdParam)) {
        openEditModal(taskIdParam);
      }
      next.delete('taskId');
      dirty = true;
    }

    if (dirty) {
      setSearchParams(next, { replace: true });
    }
  }, [
    searchParams,
    setSearchParams,
    initialized,
    tasks,
    setPreset,
    openEditModal,
  ]);

  useKeyboardShortcut({ key: 'n', shift: true, ctrlOrMeta: true }, () =>
    openCreateModal(),
  );

  const notesById = useMemo(
    () => new Map(notes.map((n) => [n.id, n])),
    [notes],
  );
  const allTags = useMemo(() => extractAllTaskTags(tasks), [tasks]);
  const allCategories = useMemo(
    () => extractAllTaskCategories(tasks),
    [tasks],
  );
  const allGroups = useMemo(() => extractAllTaskGroups(tasks), [tasks]);

  const visibleTasks = useMemo(
    () =>
      filterAndSortTasks(tasks, {
        preset,
        statusFilter,
        priorityFilter,
        tagFilter,
        categoryFilter,
        searchQuery,
        sortBy,
      }),
    [
      tasks,
      preset,
      statusFilter,
      priorityFilter,
      tagFilter,
      categoryFilter,
      searchQuery,
      sortBy,
    ],
  );

  const boardTasks = useMemo(() => {
    if (preset === 'active') {
      return filterAndSortTasks(tasks, {
        preset: 'all',
        statusFilter,
        priorityFilter,
        tagFilter,
        categoryFilter,
        searchQuery,
        sortBy,
      });
    }
    if (preset === 'today') {
      if (statusFilter !== 'all' && statusFilter !== 'backlog') {
        return visibleTasks;
      }
      const backlogTasks = filterAndSortTasks(tasks, {
        preset: 'backlog',
        statusFilter,
        priorityFilter,
        tagFilter,
        categoryFilter,
        searchQuery,
        sortBy,
      });
      if (backlogTasks.length === 0) return visibleTasks;
      const seen = new Set(visibleTasks.map((t) => t.id));
      const merged = [...visibleTasks];
      for (const task of backlogTasks) {
        if (!seen.has(task.id)) {
          seen.add(task.id);
          merged.push(task);
        }
      }
      return merged;
    }
    return visibleTasks;
  }, [
    tasks,
    preset,
    visibleTasks,
    statusFilter,
    priorityFilter,
    tagFilter,
    categoryFilter,
    searchQuery,
    sortBy,
  ]);

  const listBacklogTasks = useMemo(() => {
    if (preset !== 'active') return [];
    return filterAndSortTasks(tasks, {
      preset: 'backlog',
      statusFilter,
      priorityFilter,
      tagFilter,
      categoryFilter,
      searchQuery,
      sortBy,
    });
  }, [
    tasks,
    preset,
    statusFilter,
    priorityFilter,
    tagFilter,
    categoryFilter,
    searchQuery,
    sortBy,
  ]);

  const activeCount = useMemo(
    () =>
      tasks.filter((t) => t.status !== 'done' && !isTaskInBacklog(t)).length,
    [tasks],
  );

  const maybePromptTopicSync = useCallback(
    (taskId: string, nextStatus: TaskStatus) => {
      if (nextStatus !== 'done') return;
      const target = tasks.find((t) => t.id === taskId);
      if (target && target.status !== 'done' && target.topic_id) {
        const { topics, skills } = useSkillStore.getState();
        const linkedTopic = topics.find(
          (tp) => tp.id === target.topic_id && !tp.deleted_at,
        );
        if (linkedTopic && !linkedTopic.is_completed) {
          const parentSkill = skills.find((s) => s.id === linkedTopic.skill_id);
          setTopicSyncPrompt({
            topicId: linkedTopic.id,
            topicTitle: linkedTopic.title,
            skillName: parentSkill?.name ?? 'Skill',
          });
          if (topicPromptTimerRef.current !== null) {
            window.clearTimeout(topicPromptTimerRef.current);
          }
          topicPromptTimerRef.current = window.setTimeout(() => {
            topicPromptTimerRef.current = null;
            setTopicSyncPrompt(null);
          }, 7000);
        }
      }
    },
    [tasks],
  );

  const handleToggleComplete = useCallback(
    async (id: string) => {
      const target = tasks.find((t) => t.id === id);
      await toggleCompleted(id);
      if (target && target.status !== 'done') {
        maybePromptTopicSync(id, 'done');
      }
    },
    [tasks, toggleCompleted, maybePromptTopicSync],
  );

  const handleToggleStarred = useCallback(
    async (id: string) => {
      await toggleStarred(id);
    },
    [toggleStarred],
  );

  const handleChangeStatus = useCallback(
    async (id: string, status: TaskStatus) => {
      await updateTask(id, { status, isBacklog: false });
      maybePromptTopicSync(id, status);
    },
    [updateTask, maybePromptTopicSync],
  );

  const handleMoveToBacklog = useCallback(
    async (id: string) => {
      await updateTask(id, {
        status: 'todo',
        isBacklog: true,
        dueDate: null,
        dueTime: null,
      });
    },
    [updateTask],
  );

  const handleMoveToActive = useCallback(
    async (id: string) => {
      await updateTask(id, { isBacklog: false });
    },
    [updateTask],
  );

  const handleScheduleToday = useCallback(
    async (id: string) => {
      await updateTask(id, {
        dueDate: getTodayDateString(),
        isBacklog: false,
      });
    },
    [updateTask],
  );

  const handleAddTaskToGroup = useCallback(
    (groupName: string, isBacklog?: boolean) => {
      openCreateModal([], {
        group: groupName || null,
        isBacklog: isBacklog ?? preset === 'backlog',
      });
    },
    [openCreateModal, preset],
  );

  const handleMoveTaskColumn = useCallback(
    async (
      taskId: string,
      targetColumn: BoardColumnId,
      group?: string | null,
    ) => {
      if (targetColumn === 'backlog') {
        await updateTask(taskId, {
          status: 'todo',
          isBacklog: true,
          dueDate: null,
          dueTime: null,
          ...(group !== undefined ? { group } : {}),
        });
        return;
      }
      await updateTask(taskId, {
        status: targetColumn,
        isBacklog: false,
        ...(group !== undefined ? { group } : {}),
      });
      maybePromptTopicSync(taskId, targetColumn);
    },
    [updateTask, maybePromptTopicSync],
  );

  const handleQuickCreateInColumn = useCallback(
    async (targetColumn: BoardColumnId, rawInput: string) => {
      const parsed = parseQuickAddTaskInput(rawInput);
      if (!parsed.title) return;
      const isBacklog = targetColumn === 'backlog';
      await createTask({
        title: parsed.title,
        ...(parsed.group ? { group: parsed.group } : {}),
        status: isBacklog ? 'todo' : targetColumn,
        isBacklog,
        priority: 'medium',
      });
    },
    [createTask],
  );

  const handleMoveTaskToGroup = useCallback(
    async (taskId: string, group: string | null) => {
      await updateTask(taskId, { group });
    },
    [updateTask],
  );

  const editingTask = editingTaskId
    ? tasks.find((t) => t.id === editingTaskId) ?? null
    : null;

  if (loading && !initialized) {
    return <LoadingState label="Loading tasks…" />;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Tasks"
        subtitle={`${activeCount} active task${activeCount === 1 ? '' : 's'}`}
        actions={
          <div className="flex items-center gap-2.5">
            <span
              role="status"
              aria-live="polite"
              className="inline-flex items-center gap-1 text-[11px] text-muted-foreground"
            >
              {saveStatus === 'saving' ? (
                <>
                  <Loader2
                    className="h-3 w-3 animate-spin"
                    aria-hidden="true"
                  />
                  <span>Saving…</span>
                </>
              ) : saveStatus === 'error' ? (
                <>
                  <AlertCircle
                    className="h-3 w-3 text-destructive"
                    aria-hidden="true"
                  />
                  <span className="text-destructive">Save error</span>
                </>
              ) : (
                <>
                  <Check className="h-3 w-3" aria-hidden="true" />
                  <span>Saved</span>
                </>
              )}
            </span>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                useAppStore
                  .getState()
                  .triggerAiPrompt(
                    'Hãy kiểm tra lịch trống hôm nay và ngày mai qua get_calendar_events, đối chiếu với các task ưu tiên cao/đến hạn qua get_tasks, rồi tự động sắp xếp các khung giờ học/làm việc phù hợp vào Calendar giúp tôi.',
                  )
              }
              title="Nexus AI: Auto-schedule priority tasks into free calendar slots"
              data-testid="tasks-ai-autoschedule"
              className="border-[#e07a5f]/30 text-foreground hover:border-[#e07a5f]/60 hover:bg-[#e07a5f]/10"
            >
              <AndromedaIcon className="h-3.5 w-3.5 text-[#e07a5f]" />
              <span>Auto-Schedule Free Slots</span>
            </Button>

            <Button
              type="button"
              size="sm"
              onClick={() =>
                openCreateModal([], { isBacklog: preset === 'backlog' })
              }
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>New Task</span>
            </Button>
          </div>
        }
      />

      {error ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-foreground"
        >
          <AlertCircle
            className="h-3.5 w-3.5 shrink-0 text-destructive"
            aria-hidden="true"
          />
          <span>{error}</span>
        </div>
      ) : null}

      <TaskQuickAdd
        existingGroups={allGroups}
        defaultBacklog={preset === 'backlog'}
        onCreate={async (input) => {
          await createTask(input);
        }}
      />

      <TaskFiltersBar
        tasks={tasks}
        viewMode={viewMode}
        boardLayout={boardLayout}
        groupBy={groupBy}
        preset={preset}
        statusFilter={statusFilter}
        priorityFilter={priorityFilter}
        tagFilter={tagFilter}
        categoryFilter={categoryFilter}
        searchQuery={searchQuery}
        sortBy={sortBy}
        allTags={allTags}
        allCategories={allCategories}
        onChangeViewMode={setViewMode}
        onChangeBoardLayout={handleChangeBoardLayout}
        onChangeGroupBy={setGroupBy}
        onChangePreset={setPreset}
        onChangeStatusFilter={setStatusFilter}
        onChangePriorityFilter={setPriorityFilter}
        onChangeTagFilter={setTagFilter}
        onChangeCategoryFilter={setCategoryFilter}
        onChangeSearchQuery={setSearchQuery}
        onChangeSortBy={setSortBy}
        onClearFilters={clearFilters}
      />

      {(
        viewMode === 'board'
          ? boardTasks.length === 0
          : viewMode === 'list'
            ? visibleTasks.length === 0 && listBacklogTasks.length === 0
            : visibleTasks.length === 0
      ) ? (
        <EmptyState
          icon={CheckSquare}
          title={
            tasks.length === 0
              ? 'No tasks yet'
              : 'No tasks match the current filter'
          }
          description={
            tasks.length === 0
              ? 'Use the quick-add bar above or click New Task to create your first task.'
              : 'Try adjusting your search query or clearing active filters.'
          }
          action={
            tasks.length === 0 ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => openCreateModal()}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Create first task</span>
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={clearFilters}
              >
                Clear filters
              </Button>
            )
          }
        />
      ) : viewMode === 'list' ? (
        <TaskListView
          tasks={visibleTasks}
          backlogTasks={listBacklogTasks}
          notesById={notesById}
          groupBy={groupBy}
          onToggleComplete={handleToggleComplete}
          onToggleStarred={handleToggleStarred}
          onChangeStatus={handleChangeStatus}
          onMoveToBacklog={handleMoveToBacklog}
          onMoveTaskToGroup={handleMoveTaskToGroup}
          onEditTask={openEditModal}
          onMoveToActive={handleMoveToActive}
          onScheduleToday={handleScheduleToday}
          onAddTaskToGroup={handleAddTaskToGroup}
        />
      ) : viewMode === 'board' ? (
        <TaskBoardView
          tasks={boardTasks}
          notesById={notesById}
          groupBy={groupBy}
          layout={boardLayout}
          showAllDone={preset === 'completed'}
          onToggleComplete={handleToggleComplete}
          onToggleStarred={handleToggleStarred}
          onMoveTaskColumn={handleMoveTaskColumn}
          onQuickCreateInColumn={handleQuickCreateInColumn}
          onEditTask={openEditModal}
          onMoveToActive={handleMoveToActive}
          onScheduleToday={handleScheduleToday}
          onAddTaskToGroup={handleAddTaskToGroup}
        />
      ) : (
        <TaskScheduleView
          tasks={visibleTasks}
          notesById={notesById}
          onToggleComplete={handleToggleComplete}
          onEditTask={openEditModal}
        />
      )}

      <TaskEditorDialog
        open={editorOpen}
        editingTaskId={editingTaskId}
        task={editingTask}
        prefillLinkedNoteIds={prefillLinkedNoteIds}
        prefillGroup={prefillGroup}
        prefillBacklog={prefillBacklog}
        notes={notes}
        existingCategories={allCategories}
        existingGroups={allGroups}
        onSave={async (payload, original) => {
          if (original) {
            const patch: UpdateTaskPatch = {
              title: payload.title,
              description: payload.description,
              status: payload.status,
              priority: payload.priority,
              startDate: payload.startDate || null,
              dueDate: payload.dueDate || null,
              dueTime: payload.dueTime || null,
              durationMinutes: payload.durationMinutes,
              category: payload.category || null,
              group: payload.group || null,
              isBacklog: payload.isBacklog,
              isStarred: payload.isStarred,
              tags: payload.tags,
              linkedNoteIds: payload.linkedNoteIds,
              skill_id: payload.skill_id,
              topic_id: payload.topic_id,
            };
            const previous: UpdateTaskPatch = {
              ...original,
              description: original.description ?? '',
              startDate: original.startDate ?? null,
              dueDate: original.dueDate ?? null,
              dueTime: original.dueTime ?? null,
              durationMinutes: original.durationMinutes ?? null,
              category: original.category ?? null,
              group: original.group ?? null,
              isBacklog: original.status !== 'done' && original.isBacklog === true,
              isStarred: Boolean(original.isStarred),
              skill_id: original.skill_id ?? null,
              topic_id: original.topic_id ?? null,
            };
            const entries = Object.entries(patch).filter(([field, value]) =>
              JSON.stringify(value) !== JSON.stringify(previous[field as keyof UpdateTaskPatch]),
            );
            if (entries.length) {
              await updateTask(original.id, Object.fromEntries(entries), original);
            }
          } else {
            await createTask({
              title: payload.title,
              description: payload.description,
              status: payload.status,
              priority: payload.priority,
              ...(payload.startDate ? { startDate: payload.startDate } : {}),
              ...(payload.dueDate ? { dueDate: payload.dueDate } : {}),
              ...(payload.dueTime ? { dueTime: payload.dueTime } : {}),
              ...(payload.durationMinutes !== null
                ? { durationMinutes: payload.durationMinutes }
                : {}),
              ...(payload.category ? { category: payload.category } : {}),
              ...(payload.group ? { group: payload.group } : {}),
              isBacklog: payload.isBacklog,
              isStarred: payload.isStarred,
              tags: payload.tags,
              linkedNoteIds: payload.linkedNoteIds,
              ...(payload.skill_id ? { skill_id: payload.skill_id } : {}),
              ...(payload.topic_id ? { topic_id: payload.topic_id } : {}),
            });
          }
        }}
        onDelete={deleteTask}
        onClose={closeEditor}
      />

      {topicSyncPrompt ? (
        <div
          role="status"
          aria-live="polite"
          data-testid="skill-topic-sync-toast"
          className="fixed right-5 bottom-5 z-50 flex items-center gap-3 rounded-xl border border-[#1E2623] bg-[#0D1210] px-3.5 py-2.5 text-xs text-[#E4E8E6] shadow-[0_12px_32px_rgba(0,0,0,0.5)]"
        >
          <GraduationCap
            className="h-4 w-4 shrink-0 text-[#6E9E88]"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <p className="font-medium text-[#E4E8E6]">
              Complete topic &ldquo;{topicSyncPrompt.topicTitle}&rdquo;?
            </p>
            <p className="text-[11px] text-[#7E8B85]">
              {topicSyncPrompt.skillName}
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              const id = topicSyncPrompt.topicId;
              setTopicSyncPrompt(null);
              void useSkillStore.getState().toggleTopic(id);
            }}
            className="h-7 border-[#6E9E88]/40 bg-[#6E9E88]/15 px-2.5 text-[11px] text-[#8AB8A3] hover:bg-[#6E9E88]/25"
          >
            Mark Topic Done
          </Button>
          <button
            type="button"
            onClick={() => setTopicSyncPrompt(null)}
            aria-label="Dismiss topic completion prompt"
            className="rounded p-1 text-[#7E8B85] hover:bg-white/[0.06] hover:text-[#E4E8E6] cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
