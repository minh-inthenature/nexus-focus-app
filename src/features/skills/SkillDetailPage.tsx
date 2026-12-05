import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Folder,
  GraduationCap,
  Pencil,
  Play,
  Plus,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingState } from '@/components/common/LoadingState';
import { Button } from '@/components/ui/button';
import { useFocusStore } from '@/features/focus/stores/useFocusStore';
import { useNotesStore } from '@/features/notes/stores/useNotesStore';
import { useTasksStore } from '@/features/tasks/stores/useTasksStore';
import { buildFolderPathMap, type SkillTopicRecord } from '@/services';
import { cn } from '@/utils/cn';
import { DeleteSkillGroupDialog } from './components/DeleteSkillGroupDialog';
import { SkillEditorDialog } from './components/SkillEditorDialog';

const LazySkillMindmapWidget = lazy(() =>
  import('./components/SkillMindmapWidget').then((m) => ({
    default: m.SkillMindmapWidget,
  })),
);
import {
  formatFocusHours,
  getSkillColorMeta,
  getSkillIcon,
} from './skillVisuals';
import {
  computeSkillFocusMinutes,
  computeSkillProgress,
  useSkillStore,
} from './useSkillStore';

interface TopicSectionGroup {
  readonly sectionName: string;
  readonly topics: readonly SkillTopicRecord[];
  readonly completedCount: number;
}

/**
 * Desktop Skill detail workspace pairing a collapsible syllabus checklist &
 * inline topic editor (left ~68%) with Linked Folders and Linked Tasks (right ~32%).
 */
export function SkillDetailPage() {
  const { skillId = '' } = useParams<{ skillId: string }>();
  const navigate = useNavigate();

  const skills = useSkillStore((s) => s.skills);
  const topics = useSkillStore((s) => s.topics);
  const initialized = useSkillStore((s) => s.initialized);
  const loading = useSkillStore((s) => s.loading);
  const loadSkills = useSkillStore((s) => s.loadSkills);
  const updateSkill = useSkillStore((s) => s.updateSkill);
  const updateSkillMindmap = useSkillStore((s) => s.updateSkillMindmap);
  const deleteSkill = useSkillStore((s) => s.deleteSkill);
  const addTopic = useSkillStore((s) => s.addTopic);
  const updateTopic = useSkillStore((s) => s.updateTopic);
  const updateTopicNote = useSkillStore((s) => s.updateTopicNote);
  const toggleTopic = useSkillStore((s) => s.toggleTopic);
  const deleteTopic = useSkillStore((s) => s.deleteTopic);
  const renameTopicSection = useSkillStore((s) => s.renameTopicSection);
  const deleteTopicSection = useSkillStore((s) => s.deleteTopicSection);
  const reorderTopics = useSkillStore((s) => s.reorderTopics);
  const linkFolderToSkill = useSkillStore((s) => s.linkFolderToSkill);

  const folders = useNotesStore((s) => s.folders);
  const notes = useNotesStore((s) => s.notes);
  const initializeNotes = useNotesStore((s) => s.initialize);
  const setSelectedFolderFilterId = useNotesStore(
    (s) => s.setSelectedFolderFilterId,
  );

  const tasks = useTasksStore((s) => s.tasks);
  const initializeTasks = useTasksStore((s) => s.initialize);
  const createTask = useTasksStore((s) => s.createTask);
  const toggleTaskCompleted = useTasksStore((s) => s.toggleCompleted);

  const sessions = useFocusStore((s) => s.sessions);
  const initializeFocus = useFocusStore((s) => s.initialize);
  const launchForTask = useFocusStore((s) => s.launchForTask);

  const [sectionDraft, setSectionDraft] = useState('General');
  const [topicDraft, setTopicDraft] = useState('');
  const [addingTopic, setAddingTopic] = useState(false);
  const [collapsedSections, setCollapsedSections] = useState<
    Record<string, boolean>
  >({});
  const [editingTopic, setEditingTopic] = useState<{
    id: string;
    value: string;
  } | null>(null);
  const [editingSection, setEditingSection] = useState<{
    oldName: string;
    value: string;
  } | null>(null);
  const [deletingSection, setDeletingSection] = useState<{
    sectionName: string;
    topicCount: number;
  } | null>(null);
  const [openNoteTopicId, setOpenNoteTopicId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [editorOpen, setEditorOpen] = useState(false);
  const [folderToLinkId, setFolderToLinkId] = useState('');
  const [spawnedTaskTopicId, setSpawnedTaskTopicId] = useState<string | null>(
    null,
  );

  useEffect(() => {
    void loadSkills();
    void initializeNotes();
    void initializeTasks();
    void initializeFocus();
  }, [loadSkills, initializeNotes, initializeTasks, initializeFocus]);

  const skill = useMemo(
    () => skills.find((s) => s.id === skillId) ?? null,
    [skills, skillId],
  );

  const skillTopics = useMemo(
    () =>
      topics
        .filter((t) => t.skill_id === skillId && !t.deleted_at)
        .sort(
          (a, b) =>
            a.order_index - b.order_index ||
            a.created_at.localeCompare(b.created_at),
        ),
    [topics, skillId],
  );

  const sectionNames = useMemo(
    () => Array.from(new Set(skillTopics.map((t) => t.section_name))),
    [skillTopics],
  );

  const groupedSections = useMemo<readonly TopicSectionGroup[]>(() => {
    const bySection = new Map<string, SkillTopicRecord[]>();
    for (const topic of skillTopics) {
      const bucket = bySection.get(topic.section_name) ?? [];
      bucket.push(topic);
      bySection.set(topic.section_name, bucket);
    }
    return Array.from(bySection.entries()).map(([sectionName, list]) => ({
      sectionName,
      topics: list,
      completedCount: list.filter((t) => t.is_completed).length,
    }));
  }, [skillTopics]);

  const progress = useMemo(
    () => computeSkillProgress(topics, skillId),
    [topics, skillId],
  );
  const focusMinutes = useMemo(
    () => computeSkillFocusMinutes(tasks, sessions, skillId),
    [tasks, sessions, skillId],
  );

  const folderPathMap = useMemo(() => buildFolderPathMap(folders), [folders]);
  const linkedFolders = useMemo(
    () => folders.filter((f) => f.skill_id === skillId),
    [folders, skillId],
  );
  const unlinkedFolders = useMemo(
    () =>
      folders
        .filter((f) => f.skill_id !== skillId)
        .sort((a, b) =>
          (folderPathMap.get(a.id) ?? a.name).localeCompare(
            folderPathMap.get(b.id) ?? b.name,
            undefined,
            { sensitivity: 'base' },
          ),
        ),
    [folders, skillId, folderPathMap],
  );

  const linkedTasks = useMemo(
    () =>
      tasks
        .filter((t) => !t.deletedAt && t.skill_id === skillId)
        .sort((a, b) => {
          const aDone = a.status === 'done' ? 1 : 0;
          const bDone = b.status === 'done' ? 1 : 0;
          if (aDone !== bDone) return aDone - bDone;
          return b.updatedAt.localeCompare(a.updatedAt);
        }),
    [tasks, skillId],
  );

  const topicTitleMap = useMemo(
    () => new Map(skillTopics.map((t) => [t.id, t.title])),
    [skillTopics],
  );

  if (loading && !initialized) {
    return <LoadingState label="Loading skill syllabus…" />;
  }

  if (!skill) {
    return (
      <div className="py-12">
        <EmptyState
          icon={GraduationCap}
          title="Skill not found"
          description="This skill may have been deleted or synced from another device."
          action={
            <Button variant="outline" size="sm" asChild>
              <Link to="/skills">Back to Skills</Link>
            </Button>
          }
        />
      </div>
    );
  }

  const Icon = getSkillIcon(skill.icon);
  const colorMeta = getSkillColorMeta(skill.color);

  const handleAddTopic = async (e: FormEvent) => {
    e.preventDefault();
    const title = topicDraft.trim();
    if (!title || addingTopic) return;
    setAddingTopic(true);
    try {
      await addTopic({
        skill_id: skill.id,
        section_name: sectionDraft.trim() || 'General',
        title,
      });
      setTopicDraft('');
    } finally {
      setAddingTopic(false);
    }
  };

  const commitInlineTopicEdit = async () => {
    if (!editingTopic) return;
    const current = editingTopic;
    setEditingTopic(null);
    const trimmed = current.value.trim();
    if (!trimmed) return;
    await updateTopic(current.id, { title: trimmed });
  };

  const handleTopicEditKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void commitInlineTopicEdit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setEditingTopic(null);
    }
  };

  const commitSectionRename = async () => {
    if (!editingSection) return;
    const current = editingSection;
    setEditingSection(null);
    const trimmed = current.value.trim();
    if (!trimmed || trimmed === current.oldName) return;
    await renameTopicSection(skill.id, current.oldName, trimmed);
    if (sectionDraft === current.oldName) {
      setSectionDraft(trimmed);
    }
  };

  const handleSectionRenameKeyDown = (
    event: KeyboardEvent<HTMLInputElement>,
  ) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void commitSectionRename();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setEditingSection(null);
    }
  };

  const openTopicNote = (topic: SkillTopicRecord) => {
    if (openNoteTopicId === topic.id) {
      setOpenNoteTopicId(null);
      return;
    }
    setOpenNoteTopicId(topic.id);
    setNoteDraft(topic.progress_note ?? '');
  };

  const commitTopicNote = async (topicId: string, nextValue: string) => {
    setOpenNoteTopicId((curr) => (curr === topicId ? null : curr));
    const current = skillTopics.find((t) => t.id === topicId);
    const normalized = nextValue.trim() || null;
    if ((current?.progress_note ?? null) === normalized) return;
    await updateTopicNote(topicId, normalized);
  };

  const handleTopicNoteKeyDown = (
    event: KeyboardEvent<HTMLTextAreaElement>,
    topicId: string,
  ) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      void commitTopicNote(topicId, noteDraft);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setOpenNoteTopicId(null);
    }
  };

  const moveTopicBy = async (topicId: string, direction: -1 | 1) => {
    const idx = skillTopics.findIndex((t) => t.id === topicId);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= skillTopics.length) return;
    const nextOrder = skillTopics.map((t) => t.id);
    const [moved] = nextOrder.splice(idx, 1);
    if (!moved) return;
    nextOrder.splice(targetIdx, 0, moved);
    await reorderTopics(skill.id, nextOrder);
  };

  const handleSpawnTaskForTopic = async (topic: SkillTopicRecord) => {
    await createTask({
      title: topic.title,
      group: skill.name,
      skill_id: skill.id,
      topic_id: topic.id,
      isBacklog: false,
    });
    setSpawnedTaskTopicId(topic.id);
    window.setTimeout(() => {
      setSpawnedTaskTopicId((prev) => (prev === topic.id ? null : prev));
    }, 1800);
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-2">
        <Link
          to="/skills"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to Skills</span>
        </Link>
      </div>

      {/* Two-Column Desktop Layout (~68% Syllabus / ~32% Linked Context) */}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-[minmax(0,1fr)_290px] xl:grid-cols-[minmax(0,1fr)_320px]">
        {/* Left Column: Header + Quick-Add + Grouped Syllabus Checklist */}
        <div className="min-w-0 space-y-5">
          <section className="rounded-xl border border-border bg-card p-5 [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210]">
            <div className="flex items-start justify-between gap-4">
              <div className="flex min-w-0 items-start gap-3.5">
                <span
                  className={cn(
                    'flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border',
                    colorMeta.iconClass,
                  )}
                >
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <h1 className="text-lg font-semibold tracking-tight text-foreground [.forest_&]:text-[#E4E8E6]">
                    {skill.name}
                  </h1>
                  {skill.description ? (
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      {skill.description}
                    </p>
                  ) : null}
                </div>
              </div>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setEditorOpen(true)}
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Edit</span>
              </Button>
            </div>

            <div className="mt-5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums">
                <span className="text-muted-foreground">
                  {progress.completed} of {progress.total} topics completed (
                  {progress.percentage}%)
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  <Clock className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                  <span>
                    {formatFocusHours(focusMinutes)} focused
                    {skill.target_hours !== undefined
                      ? ` / ${skill.target_hours}h target`
                      : ''}
                  </span>
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-muted/60 [.forest_&]:bg-[#1A221F]">
                <div
                  className={cn(
                    'h-full rounded-full transition-[width] duration-200',
                    colorMeta.barClass,
                  )}
                  style={{ width: `${progress.percentage}%` }}
                />
              </div>
            </div>
          </section>

          {/* Quick-Add Syllabus Topic */}
          <form
            onSubmit={(e) => void handleAddTopic(e)}
            className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3 sm:flex-row sm:items-center [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210]"
          >
            <input
              type="text"
              list="skill-section-suggestions"
              value={sectionDraft}
              onChange={(e) => setSectionDraft(e.target.value)}
              placeholder="Section (e.g. Chapter 1)"
              aria-label="Topic section"
              className="h-9 rounded-md border border-border bg-background px-2.5 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring sm:w-44"
            />
            <datalist id="skill-section-suggestions">
              {sectionNames.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>

            <input
              type="text"
              value={topicDraft}
              onChange={(e) => setTopicDraft(e.target.value)}
              placeholder="Add syllabus topic (e.g. Z-Transform Properties)…"
              aria-label="New syllabus topic title"
              className="h-9 min-w-0 flex-1 rounded-md border border-border bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
            />

            <Button
              type="submit"
              size="sm"
              disabled={!topicDraft.trim() || addingTopic}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Add Topic</span>
            </Button>
          </form>

          {/* Grouped Collapsible Checklist Sections */}
          {groupedSections.length === 0 ? (
            <div className="rounded-xl border border-border bg-card px-4 py-10 text-center text-xs text-muted-foreground [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210]">
              No syllabus topics yet. Add a section and topic above to start
              tracking progress.
            </div>
          ) : (
            <div className="space-y-3">
              {groupedSections.map((group) => {
                const isCollapsed = Boolean(
                  collapsedSections[group.sectionName],
                );
                const pct =
                  group.topics.length > 0
                    ? Math.round(
                        (group.completedCount / group.topics.length) * 100,
                      )
                    : 0;

                return (
                  <section
                    key={group.sectionName}
                    data-testid={`skill-section-card-${group.sectionName}`}
                    className="overflow-hidden rounded-xl border border-border bg-card [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210]"
                  >
                    <div className="group/sec flex w-full items-center justify-between gap-2 bg-muted/20 px-4 py-2.5 transition-colors hover:bg-muted/35 [.forest_&]:hover:bg-white/[0.025]">
                      {editingSection?.oldName === group.sectionName ? (
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          {isCollapsed ? (
                            <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                          ) : (
                            <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
                          )}
                          <input
                            type="text"
                            autoFocus
                            value={editingSection.value}
                            onChange={(e) =>
                              setEditingSection((prev) =>
                                prev ? { ...prev, value: e.target.value } : null,
                              )
                            }
                            onKeyDown={handleSectionRenameKeyDown}
                            onBlur={() => void commitSectionRename()}
                            data-testid="skill-section-rename-input"
                            aria-label={`Rename group ${group.sectionName}`}
                            className="h-7 min-w-0 flex-1 rounded border border-[#6E9E88]/60 bg-background px-2 text-xs font-semibold tracking-wide text-foreground uppercase focus:outline-none [.forest_&]:bg-[#0A0E0C] [.forest_&]:text-[#E4E8E6]"
                          />
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            setCollapsedSections((prev) => ({
                              ...prev,
                              [group.sectionName]: !prev[group.sectionName],
                            }))
                          }
                          aria-expanded={!isCollapsed}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
                        >
                          {isCollapsed ? (
                            <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                          ) : (
                            <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
                          )}
                          <span className="truncate text-xs font-semibold tracking-wide text-foreground uppercase [.forest_&]:text-[#E4E8E6]">
                            {group.sectionName}
                          </span>
                        </button>
                      )}

                      <div className="flex shrink-0 items-center gap-2 text-[11px] tabular-nums text-muted-foreground">
                        <span>
                          {group.completedCount}/{group.topics.length}
                        </span>
                        <span className="hidden h-1 w-14 overflow-hidden rounded-full bg-muted sm:inline-block">
                          <span
                            className={cn('block h-full rounded-full', colorMeta.barClass)}
                            style={{ width: `${pct}%` }}
                          />
                        </span>
                        <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover/sec:opacity-100 focus-within:opacity-100">
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() =>
                              setEditingSection({
                                oldName: group.sectionName,
                                value: group.sectionName,
                              })
                            }
                            data-testid={`skill-group-rename-${group.sectionName}`}
                            aria-label={`Rename group ${group.sectionName}`}
                            title="Rename group"
                            className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setDeletingSection({
                                sectionName: group.sectionName,
                                topicCount: group.topics.length,
                              })
                            }
                            data-testid={`skill-group-delete-${group.sectionName}`}
                            aria-label={`Delete group ${group.sectionName}`}
                            title="Delete group"
                            className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-[#D46A6A]/15 hover:text-[#D46A6A] cursor-pointer"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    </div>

                    {!isCollapsed ? (
                      <div className="divide-y divide-border/70 border-t border-border/70 [.forest_&]:divide-[#1E2623] [.forest_&]:border-[#1E2623]">
                        {group.topics.map((topic) => {
                          const isEditing = editingTopic?.id === topic.id;
                          const isNoteOpen = openNoteTopicId === topic.id;
                          const hasNote = Boolean(topic.progress_note?.trim());
                          const globalIdx = skillTopics.findIndex(
                            (t) => t.id === topic.id,
                          );
                          const spawned = spawnedTaskTopicId === topic.id;

                          return (
                            <div
                              key={topic.id}
                              data-testid={`skill-topic-row-${topic.id}`}
                              className="group transition-colors hover:bg-accent/40 [.forest_&]:hover:bg-white/[0.03]"
                            >
                              <div className="flex items-start justify-between gap-2 px-4 py-2.5">
                                <div className="flex min-w-0 flex-1 items-start gap-3">
                                  <button
                                    type="button"
                                    onClick={() => void toggleTopic(topic.id)}
                                    aria-pressed={topic.is_completed}
                                    aria-label={
                                      topic.is_completed
                                        ? `Mark "${topic.title}" incomplete`
                                        : `Mark "${topic.title}" complete`
                                    }
                                    className={cn(
                                      'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors cursor-pointer',
                                      topic.is_completed
                                        ? 'border-[#6FA38C] bg-[#4F7766] text-white'
                                        : 'border-border bg-background hover:border-[#6E9E88]',
                                    )}
                                  >
                                    {topic.is_completed ? (
                                      <Check className="h-3 w-3 stroke-[2.5]" />
                                    ) : null}
                                  </button>

                                  <div className="min-w-0 flex-1">
                                    {isEditing ? (
                                      <input
                                        type="text"
                                        value={editingTopic.value}
                                        onChange={(e) =>
                                          setEditingTopic((prev) =>
                                            prev
                                              ? { ...prev, value: e.target.value }
                                              : null,
                                          )
                                        }
                                        onKeyDown={handleTopicEditKeyDown}
                                        onBlur={() => void commitInlineTopicEdit()}
                                        autoFocus
                                        aria-label="Edit topic title"
                                        className="h-7 w-full rounded border border-ring bg-background px-2 text-xs text-foreground focus:outline-none"
                                      />
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setEditingTopic({
                                            id: topic.id,
                                            value: topic.title,
                                          })
                                        }
                                        className={cn(
                                          'w-full truncate text-left text-sm transition-colors cursor-pointer',
                                          topic.is_completed
                                            ? 'text-muted-foreground line-through'
                                            : 'text-foreground [.forest_&]:text-[#E4E8E6]',
                                        )}
                                      >
                                        {topic.title}
                                      </button>
                                    )}

                                    {hasNote && !isNoteOpen ? (
                                      <button
                                        type="button"
                                        onClick={() => openTopicNote(topic)}
                                        data-testid={`skill-topic-note-preview-${topic.id}`}
                                        className="mt-0.5 block w-full truncate text-left text-xs text-muted-foreground hover:text-foreground cursor-pointer"
                                      >
                                        ↳ {topic.progress_note}
                                      </button>
                                    ) : null}
                                  </div>
                                </div>

                                <div className="flex shrink-0 items-center gap-1">
                                  <button
                                    type="button"
                                    onMouseDown={(e) => {
                                      if (isNoteOpen) e.preventDefault();
                                    }}
                                    onClick={() => openTopicNote(topic)}
                                    data-testid={`skill-topic-note-btn-${topic.id}`}
                                    title={
                                      hasNote
                                        ? 'Edit progress note'
                                        : 'Add progress note'
                                    }
                                    aria-label={`Progress note for ${topic.title}`}
                                    aria-expanded={isNoteOpen}
                                    className={cn(
                                      'flex h-6 w-6 items-center justify-center rounded border transition-all cursor-pointer',
                                      hasNote || isNoteOpen
                                        ? colorMeta.badgeClass
                                        : 'border-transparent text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-accent hover:text-foreground',
                                    )}
                                  >
                                    <StickyNote className="h-3.5 w-3.5" />
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleSpawnTaskForTopic(topic)
                                    }
                                    title="Create linked task for this topic"
                                    aria-label={`Add task for ${topic.title}`}
                                    className={cn(
                                      'inline-flex h-6 items-center gap-1 rounded border px-2 text-[11px] font-medium transition-colors cursor-pointer',
                                      spawned
                                        ? 'border-[#6FA38C]/50 bg-[#4F7766]/20 text-[#8AB8A3]'
                                        : 'border-border bg-background text-muted-foreground hover:text-foreground',
                                    )}
                                  >
                                    {spawned ? (
                                      <>
                                        <Check className="h-3 w-3" />
                                        <span>Task added</span>
                                      </>
                                    ) : (
                                      <>
                                        <Plus className="h-3 w-3" />
                                        <span>Task</span>
                                      </>
                                    )}
                                  </button>

                                  <div className="hidden items-center gap-0.5 group-hover:flex">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setEditingTopic({
                                          id: topic.id,
                                          value: topic.title,
                                        })
                                      }
                                      aria-label={`Edit ${topic.title}`}
                                      title="Edit topic"
                                      className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                                    >
                                      <Pencil className="h-3 w-3" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={globalIdx <= 0}
                                      onClick={() => void moveTopicBy(topic.id, -1)}
                                      aria-label={`Move ${topic.title} up`}
                                      className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30 cursor-pointer"
                                    >
                                      <ArrowUp className="h-3 w-3" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={
                                        globalIdx < 0 ||
                                        globalIdx >= skillTopics.length - 1
                                      }
                                      onClick={() => void moveTopicBy(topic.id, 1)}
                                      aria-label={`Move ${topic.title} down`}
                                      className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-30 cursor-pointer"
                                    >
                                      <ArrowDown className="h-3 w-3" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void deleteTopic(topic.id)}
                                      aria-label={`Delete ${topic.title}`}
                                      className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-destructive cursor-pointer"
                                    >
                                      <Trash2 className="h-3 w-3" />
                                    </button>
                                  </div>
                                </div>
                              </div>

                              {isNoteOpen ? (
                                <div className="px-4 pb-3 pl-11">
                                  <div className="rounded-lg border border-border bg-background/80 p-2 [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0A0E0C]">
                                    <textarea
                                      rows={2}
                                      autoFocus
                                      value={noteDraft}
                                      onChange={(e) => setNoteDraft(e.target.value)}
                                      onBlur={() =>
                                        void commitTopicNote(topic.id, noteDraft)
                                      }
                                      onKeyDown={(e) =>
                                        handleTopicNoteKeyDown(e, topic.id)
                                      }
                                      data-testid="skill-topic-note-input"
                                      aria-label={`Progress note for ${topic.title}`}
                                      placeholder="Where did you leave off? (e.g. Done slide 1-20, need to practice ROC exercises)"
                                      className="w-full resize-none bg-transparent text-xs leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-none [.forest_&]:text-[#E4E8E6]"
                                    />
                                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
                                      <span>
                                        Saves on blur · Ctrl/Cmd + Enter
                                      </span>
                                      {noteDraft.trim() || hasNote ? (
                                        <button
                                          type="button"
                                          onMouseDown={(e) => e.preventDefault()}
                                          onClick={() =>
                                            void commitTopicNote(topic.id, '')
                                          }
                                          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                                        >
                                          <X className="h-3 w-3" />
                                          <span>Clear</span>
                                        </button>
                                      ) : null}
                                    </div>
                                  </div>
                                </div>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                  </section>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Column: Linked Context Panel (Folders + Tasks) */}
        <aside className="space-y-4">
          {/* Linked Folders */}
          <section className="rounded-xl border border-border bg-card p-4 [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210]">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Linked Folders
              </h2>
              <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] tabular-nums text-muted-foreground">
                {linkedFolders.length}
              </span>
            </div>

            {linkedFolders.length === 0 ? (
              <p className="mt-3 text-xs text-muted-foreground">
                No Vault folders linked to this skill yet.
              </p>
            ) : (
              <div className="mt-3 space-y-1.5">
                {linkedFolders.map((folder) => {
                  const noteCount = notes.filter(
                    (n) => !n.deletedAt && n.folderId === folder.id,
                  ).length;
                  return (
                    <div
                      key={folder.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-background/60 px-2.5 py-1.5 [.forest_&]:border-[#1E2623]"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedFolderFilterId(folder.id);
                          navigate('/notes');
                        }}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left text-xs font-medium text-foreground hover:underline cursor-pointer"
                      >
                        <Folder
                          className="h-3.5 w-3.5 shrink-0 text-[#6E9E88]"
                          aria-hidden="true"
                        />
                        <span className="truncate">
                          {folderPathMap.get(folder.id) ?? folder.name}
                        </span>
                        <span className="shrink-0 text-[10px] text-muted-foreground tabular-nums">
                          ({noteCount})
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void linkFolderToSkill(folder.id, null)}
                        aria-label={`Unlink ${folder.name}`}
                        title="Unlink folder"
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {unlinkedFolders.length > 0 ? (
              <div className="mt-3 flex items-center gap-1.5 border-t border-border/60 pt-3 [.forest_&]:border-[#1E2623]">
                <select
                  aria-label="Link folder to skill"
                  value={folderToLinkId}
                  onChange={(e) => setFolderToLinkId(e.target.value)}
                  className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                >
                  <option value="">Link existing folder…</option>
                  {unlinkedFolders.map((folder) => (
                    <option key={folder.id} value={folder.id}>
                      {folderPathMap.get(folder.id) ?? folder.name}
                    </option>
                  ))}
                </select>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!folderToLinkId}
                  onClick={() => {
                    if (!folderToLinkId) return;
                    const id = folderToLinkId;
                    setFolderToLinkId('');
                    void linkFolderToSkill(id, skill.id);
                  }}
                >
                  Link
                </Button>
              </div>
            ) : null}
          </section>

          {/* Linked Tasks */}
          <section className="rounded-xl border border-border bg-card p-4 [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210]">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Linked Tasks
              </h2>
              <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] tabular-nums text-muted-foreground">
                {linkedTasks.length}
              </span>
            </div>

            {linkedTasks.length === 0 ? (
              <p className="mt-3 text-xs text-muted-foreground">
                No tasks linked yet. Click <span className="font-medium">+ Task</span> on any syllabus topic.
              </p>
            ) : (
              <div className="mt-3 space-y-2">
                {linkedTasks.map((task) => {
                  const isDone = task.status === 'done';
                  const topicLabel = task.topic_id
                    ? topicTitleMap.get(task.topic_id)
                    : null;

                  return (
                    <div
                      key={task.id}
                      className="flex items-start justify-between gap-2 rounded-lg border border-border/70 bg-background/60 px-2.5 py-2 [.forest_&]:border-[#1E2623]"
                    >
                      <button
                        type="button"
                        onClick={() => void toggleTaskCompleted(task.id)}
                        aria-label={
                          isDone
                            ? `Reopen "${task.title}"`
                            : `Complete "${task.title}"`
                        }
                        className={cn(
                          'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors cursor-pointer',
                          isDone
                            ? 'border-[#6FA38C] bg-[#4F7766] text-white'
                            : 'border-border bg-background hover:border-[#6E9E88]',
                        )}
                      >
                        {isDone ? <Check className="h-3 w-3 stroke-[2.5]" /> : null}
                      </button>

                      <div className="min-w-0 flex-1">
                        <Link
                          to={`/tasks?taskId=${task.id}`}
                          className={cn(
                            'block truncate text-xs font-medium hover:underline',
                            isDone
                              ? 'text-muted-foreground line-through'
                              : 'text-foreground',
                          )}
                        >
                          {task.title}
                        </Link>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                          <span className="rounded border border-border/70 bg-muted/40 px-1.5 py-0.2">
                            {task.status === 'done'
                              ? 'Done'
                              : task.status === 'in_progress'
                                ? 'In progress'
                                : 'To do'}
                          </span>
                          {topicLabel ? (
                            <span className="truncate text-[#8AB8A3]">
                              {topicLabel}
                            </span>
                          ) : null}
                        </div>
                      </div>

                      {!isDone ? (
                        <button
                          type="button"
                          onClick={() => {
                            launchForTask(task);
                            navigate('/focus');
                          }}
                          aria-label={`Focus on "${task.title}"`}
                          title="Focus on this task"
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border/70 bg-background text-muted-foreground transition-colors hover:border-[#6E9E88]/60 hover:text-[#6E9E88] cursor-pointer"
                        >
                          <Play className="h-3 w-3 fill-current" />
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Mindmap & Architecture Diagram */}
          <Suspense
            fallback={
              <section className="rounded-xl border border-border bg-card p-4 [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210]">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Mindmap &amp; Architecture
                </h2>
                <div className="mt-3 flex h-56 items-center justify-center rounded-lg border border-[#1E2623] bg-[#111614] text-xs text-[#7E8B85]">
                  Loading canvas…
                </div>
              </section>
            }
          >
            <LazySkillMindmapWidget
              skillId={skill.id}
              skillName={skill.name}
              mindmapData={skill.mindmap_data}
              onSaveMindmap={async (nextData) => {
                await updateSkillMindmap(skill.id, nextData);
              }}
            />
          </Suspense>
        </aside>
      </div>

      <DeleteSkillGroupDialog
        open={Boolean(deletingSection)}
        sectionName={deletingSection?.sectionName ?? null}
        topicCount={deletingSection?.topicCount ?? 0}
        onMoveToGeneral={async (secName) => {
          await deleteTopicSection(skill.id, secName, 'move_to_general');
        }}
        onDeleteAll={async (secName) => {
          await deleteTopicSection(skill.id, secName, 'delete_all');
        }}
        onClose={() => setDeletingSection(null)}
      />

      <SkillEditorDialog
        open={editorOpen}
        skill={skill}
        onSave={async (payload) => {
          await updateSkill(skill.id, payload);
        }}
        onDelete={async (id) => {
          await deleteSkill(id);
          navigate('/skills', { replace: true });
        }}
        onClose={() => setEditorOpen(false)}
      />
    </div>
  );
}
