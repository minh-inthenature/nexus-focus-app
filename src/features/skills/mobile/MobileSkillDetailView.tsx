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
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  Folder,
  Link2,
  Pencil,
  Play,
  Plus,
  StickyNote,
  Trash2,
  Unlink,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useFocusStore } from '@/features/focus/stores/useFocusStore';
import { MobileTaskEditSheet } from '@/features/mobile/MobileTaskEditSheet';
import { useNotesStore } from '@/features/notes/stores/useNotesStore';
import { DeleteSkillGroupDialog } from '@/features/skills/components/DeleteSkillGroupDialog';
import { SkillEditorDialog } from '@/features/skills/components/SkillEditorDialog';

const LazySkillMindmapWidget = lazy(() =>
  import('@/features/skills/components/SkillMindmapWidget').then((m) => ({
    default: m.SkillMindmapWidget,
  })),
);
import {
  formatFocusHours,
  getSkillColorMeta,
  getSkillIcon,
} from '@/features/skills/skillVisuals';
import {
  computeSkillFocusMinutes,
  computeSkillProgress,
  useSkillStore,
} from '@/features/skills/useSkillStore';
import {
  AnimatedTaskCheckbox,
  AnimatedTaskTitle,
  useDelayedTaskCompletion,
} from '@/features/tasks/components/TaskCompletionPrimitives';
import { useTasksStore } from '@/features/tasks/stores/useTasksStore';
import { buildFolderPathMap, type SkillTopicRecord, type TaskRecord } from '@/services';
import { cn } from '@/utils/cn';
import { MobileSkillTopicSheet } from './MobileSkillTopicSheet';

type DetailTab = 'checklist' | 'folders' | 'tasks';

interface TopicSectionGroup {
  readonly sectionName: string;
  readonly topics: readonly SkillTopicRecord[];
  readonly completedCount: number;
}

export interface MobileSkillDetailViewProps {
  skillId: string;
}

/**
 * Thumb-friendly mobile Skill detail workspace featuring segmented tabs
 * (`Checklist` | `Folders` | `Tasks`), grouped syllabus topics with strict
 * left-checkbox vs. right-body tap-target separation, and full Task/Folder linking.
 */
export function MobileSkillDetailView({ skillId }: MobileSkillDetailViewProps) {
  const navigate = useNavigate();

  const skills = useSkillStore((s) => s.skills);
  const topics = useSkillStore((s) => s.topics);
  const skillsInitialized = useSkillStore((s) => s.initialized);
  const loadSkills = useSkillStore((s) => s.loadSkills);
  const updateSkill = useSkillStore((s) => s.updateSkill);
  const updateSkillMindmap = useSkillStore((s) => s.updateSkillMindmap);
  const deleteSkill = useSkillStore((s) => s.deleteSkill);
  const addTopic = useSkillStore((s) => s.addTopic);
  const toggleTopic = useSkillStore((s) => s.toggleTopic);
  const renameTopicSection = useSkillStore((s) => s.renameTopicSection);
  const deleteTopicSection = useSkillStore((s) => s.deleteTopicSection);
  const linkFolderToSkill = useSkillStore((s) => s.linkFolderToSkill);

  const folders = useNotesStore((s) => s.folders);
  const notes = useNotesStore((s) => s.notes);
  const notesInitialized = useNotesStore((s) => s.initialized);
  const initializeNotes = useNotesStore((s) => s.initialize);
  const setSelectedFolderFilterId = useNotesStore(
    (s) => s.setSelectedFolderFilterId,
  );

  const tasks = useTasksStore((s) => s.tasks);
  const tasksInitialized = useTasksStore((s) => s.initialized);
  const initializeTasks = useTasksStore((s) => s.initialize);
  const toggleCompleted = useTasksStore((s) => s.toggleCompleted);
  const { isSettling, isVisuallyDone, handleToggle } =
    useDelayedTaskCompletion(toggleCompleted);

  const sessions = useFocusStore((s) => s.sessions);
  const focusInitialized = useFocusStore((s) => s.initialized);
  const initializeFocus = useFocusStore((s) => s.initialize);
  const launchForTask = useFocusStore((s) => s.launchForTask);

  const [activeTab, setActiveTab] = useState<DetailTab>('checklist');
  const [sectionDraft, setSectionDraft] = useState('General');
  const [topicDraft, setTopicDraft] = useState('');
  const [addingTopic, setAddingTopic] = useState(false);
  const [collapsedSections, setCollapsedSections] = useState<
    Record<string, boolean>
  >({});
  const [selectedTopicId, setSelectedTopicId] = useState<string | null>(null);
  const [editingSection, setEditingSection] = useState<{
    oldName: string;
    value: string;
  } | null>(null);
  const [deletingSection, setDeletingSection] = useState<{
    sectionName: string;
    topicCount: number;
  } | null>(null);
  const [editSkillOpen, setEditSkillOpen] = useState(false);
  const [taskSheetOpen, setTaskSheetOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskRecord | null>(null);
  const [linkFolderId, setLinkFolderId] = useState('');

  useEffect(() => {
    if (!skillsInitialized) void loadSkills();
  }, [skillsInitialized, loadSkills]);

  useEffect(() => {
    if (!notesInitialized) void initializeNotes();
  }, [notesInitialized, initializeNotes]);

  useEffect(() => {
    if (!tasksInitialized) void initializeTasks();
  }, [tasksInitialized, initializeTasks]);

  useEffect(() => {
    if (!focusInitialized) void initializeFocus();
  }, [focusInitialized, initializeFocus]);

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

  const topicGroups = useMemo<TopicSectionGroup[]>(() => {
    const map = new Map<string, SkillTopicRecord[]>();
    for (const topic of skillTopics) {
      const sec = topic.section_name.trim() || 'General';
      const bucket = map.get(sec);
      if (bucket) {
        bucket.push(topic);
      } else {
        map.set(sec, [topic]);
      }
    }
    return Array.from(map.entries()).map(([sectionName, items]) => ({
      sectionName,
      topics: items,
      completedCount: items.filter((t) => t.is_completed).length,
    }));
  }, [skillTopics]);

  const existingSections = useMemo(
    () => topicGroups.map((g) => g.sectionName),
    [topicGroups],
  );

  const linkedFolders = useMemo(
    () => folders.filter((f) => !f.deletedAt && f.skill_id === skillId),
    [folders, skillId],
  );

  const unlinkableFolders = useMemo(
    () => folders.filter((f) => !f.deletedAt && f.skill_id !== skillId),
    [folders, skillId],
  );

  const folderPathMap = useMemo(() => buildFolderPathMap(folders), [folders]);

  const noteCountByFolder = useMemo(() => {
    const map = new Map<string, number>();
    for (const note of notes) {
      if (note.deletedAt || !note.folderId) continue;
      map.set(note.folderId, (map.get(note.folderId) ?? 0) + 1);
    }
    return map;
  }, [notes]);

  const linkedTasks = useMemo(
    () =>
      tasks
        .filter((t) => !t.deletedAt && t.skill_id === skillId)
        .sort((a, b) => {
          if (a.status === 'done' && b.status !== 'done') return 1;
          if (a.status !== 'done' && b.status === 'done') return -1;
          return b.updatedAt.localeCompare(a.updatedAt);
        }),
    [tasks, skillId],
  );

  const linkedTaskCountByTopic = useMemo(() => {
    const map = new Map<string, number>();
    for (const task of linkedTasks) {
      if (!task.topic_id) continue;
      map.set(task.topic_id, (map.get(task.topic_id) ?? 0) + 1);
    }
    return map;
  }, [linkedTasks]);

  const selectedTopic = useMemo(
    () =>
      selectedTopicId
        ? skillTopics.find((t) => t.id === selectedTopicId) ?? null
        : null,
    [skillTopics, selectedTopicId],
  );

  if (!skillsInitialized) {
    return (
      <div className="px-4 py-8 text-center text-xs text-[#7E8B85]">
        Loading skill…
      </div>
    );
  }

  if (!skill) {
    return (
      <div className="px-4 py-8">
        <div className="rounded-xl border border-[#1E2623] bg-[#0D1210] p-6 text-center space-y-3">
          <p className="text-sm font-medium text-[#E4E8E6]">Skill not found</p>
          <p className="text-xs text-[#7E8B85]">
            This skill may have been removed or hasn&apos;t synced yet.
          </p>
          <button
            type="button"
            onClick={() => navigate('/skills')}
            className="inline-flex h-9 items-center justify-center rounded-full bg-[#6E9E88] px-4 text-xs font-semibold text-[#0A0E0C]"
          >
            Back to Skills
          </button>
        </div>
      </div>
    );
  }

  const progress = computeSkillProgress(topics, skill.id);
  const focusMinutes = computeSkillFocusMinutes(tasks, sessions, skill.id);
  const focusLabel = formatFocusHours(focusMinutes);
  const colorMeta = getSkillColorMeta(skill.color);
  const Icon = getSkillIcon(skill.icon);

  const handleAddTopic = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = topicDraft.trim();
    if (!trimmed) return;
    setAddingTopic(true);
    try {
      await addTopic({
        skill_id: skill.id,
        section_name: sectionDraft.trim() || 'General',
        title: trimmed,
      });
      setTopicDraft('');
    } finally {
      setAddingTopic(false);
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

  const handleOpenFolderInNotes = (folderId: string) => {
    setSelectedFolderFilterId(folderId);
    navigate('/notes');
  };

  const handleLinkFolder = async () => {
    if (!linkFolderId) return;
    await linkFolderToSkill(linkFolderId, skill.id);
    setLinkFolderId('');
  };

  return (
    <div
      className="flex flex-col gap-3.5 px-4 py-3.5 pb-24"
      data-testid="mobile-skill-detail-view"
    >
      {/* Skill Header Summary Card */}
      <section className="rounded-xl border border-[#1E2623] bg-[#0D1210] p-3.5 space-y-3">
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={cn(
                'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border',
                colorMeta.iconClass,
              )}
            >
              <Icon className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h1 className="font-['Plus_Jakarta_Sans',sans-serif] text-base font-semibold text-[#E4E8E6] leading-snug break-words">
                {skill.name}
              </h1>
              {skill.description && (
                <p className="mt-0.5 text-xs text-[#7E8B85] line-clamp-2">
                  {skill.description}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setEditSkillOpen(true)}
            aria-label="Edit skill"
            className="flex h-8 shrink-0 items-center gap-1 rounded-lg border border-[#1E2623] bg-[#141A17] px-2.5 text-xs font-medium text-[#9BA8A2] active:bg-[#18221E]"
          >
            <Pencil className="h-3 w-3" />
            <span>Edit</span>
          </button>
        </div>

        {/* Progress Bar + Stats */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] tabular-nums">
            <span className="text-[#9BA8A2]">
              {progress.completed}/{progress.total} topics
            </span>
            <div className="flex items-center gap-2.5">
              <span className="inline-flex items-center gap-1 text-[#7E8B85]">
                <Clock className="h-3 w-3" />
                {focusLabel}
                {skill.target_hours ? ` / ${skill.target_hours}h` : ''}
              </span>
              <span className="font-semibold text-[#E4E8E6]">
                {progress.percentage}%
              </span>
            </div>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-[#18201D]">
            <div
              className={cn(
                'h-full rounded-full transition-all duration-300',
                colorMeta.barClass,
              )}
              style={{ width: `${progress.percentage}%` }}
            />
          </div>
        </div>
      </section>

      {/* Segmented Tabs: Checklist | Folders | Tasks */}
      <div
        role="tablist"
        aria-label="Skill sections"
        className="grid grid-cols-3 gap-1 rounded-xl border border-[#1E2623] bg-[#0A0E0C] p-1"
      >
        {(
          [
            { id: 'checklist', label: `Checklist (${skillTopics.length})` },
            { id: 'folders', label: `Folders (${linkedFolders.length})` },
            { id: 'tasks', label: `Tasks (${linkedTasks.length})` },
          ] as const
        ).map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`mobile-skill-tab-${tab.id}`}
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                'rounded-lg py-1.5 px-1 text-[11px] font-medium truncate transition-colors',
                active
                  ? 'bg-[#18221E] text-[#8AB8A3]'
                  : 'text-[#7E8B85]',
              )}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Checklist Tab */}
      {activeTab === 'checklist' && (
        <div className="space-y-3" data-testid="mobile-skill-checklist-panel">
          {/* Quick-Add Topic Bar */}
          <form
            onSubmit={(e) => void handleAddTopic(e)}
            className="rounded-xl border border-[#1E2623] bg-[#0D1210] p-2.5 space-y-2"
          >
            <div className="flex items-center gap-2">
              <input
                type="text"
                list="mobile-skill-sections"
                value={sectionDraft}
                onChange={(e) => setSectionDraft(e.target.value)}
                placeholder="Section"
                aria-label="Topic section"
                className="h-8 w-28 shrink-0 rounded-lg border border-[#1E2623] bg-[#0A0E0C] px-2.5 text-xs text-[#E4E8E6] placeholder:text-[#6E7D76] outline-none focus:border-[#8AB8A3]/60"
              />
              <datalist id="mobile-skill-sections">
                {existingSections.map((sec) => (
                  <option key={sec} value={sec} />
                ))}
              </datalist>

              <input
                type="text"
                value={topicDraft}
                onChange={(e) => setTopicDraft(e.target.value)}
                placeholder="Add syllabus topic…"
                aria-label="New topic title"
                data-testid="mobile-skill-topic-input"
                className="h-8 min-w-0 flex-1 rounded-lg border border-[#1E2623] bg-[#0A0E0C] px-2.5 text-xs text-[#E4E8E6] placeholder:text-[#6E7D76] outline-none focus:border-[#8AB8A3]/60"
              />

              <button
                type="submit"
                disabled={addingTopic || !topicDraft.trim()}
                aria-label="Add topic"
                data-testid="mobile-skill-add-topic-btn"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#6E9E88] text-[#0A0E0C] disabled:opacity-40 active:scale-95 transition-transform"
              >
                <Plus className="h-4 w-4 stroke-[2.25]" />
              </button>
            </div>
          </form>

          {topicGroups.length === 0 ? (
            <div className="rounded-xl border border-[#1E2623] bg-[#0D1210] px-4 py-8 text-center">
              <p className="text-xs font-medium text-[#E4E8E6]">
                No syllabus topics yet
              </p>
              <p className="mt-1 text-[11px] text-[#7E8B85]">
                Add chapters or milestones above to start tracking progress.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {topicGroups.map((group) => {
                const collapsed = Boolean(collapsedSections[group.sectionName]);
                return (
                  <div
                    key={group.sectionName}
                    className="rounded-xl border border-[#1E2623] bg-[#0D1210] overflow-hidden"
                  >
                    <div className="flex w-full items-center justify-between gap-2 bg-[#111614] px-3.5 py-2.5">
                      {editingSection?.oldName === group.sectionName ? (
                        <div className="flex min-w-0 flex-1 items-center gap-1.5">
                          {collapsed ? (
                            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#7E8B85]" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#7E8B85]" />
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
                            aria-label={`Rename group ${group.sectionName}`}
                            className="h-7 min-w-0 flex-1 rounded-lg border border-[#6E9E88]/60 bg-[#0A0E0C] px-2 text-xs font-semibold text-[#E4E8E6] outline-none"
                          />
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            setCollapsedSections((prev) => ({
                              ...prev,
                              [group.sectionName]: !collapsed,
                            }))
                          }
                          className="flex min-w-0 flex-1 items-center gap-1.5 text-left active:opacity-80"
                        >
                          {collapsed ? (
                            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#7E8B85]" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#7E8B85]" />
                          )}
                          <span className="truncate text-xs font-semibold text-[#E4E8E6]">
                            {group.sectionName}
                          </span>
                        </button>
                      )}

                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="rounded-full border border-[#1E2623] bg-[#0A0E0C] px-2 py-0.5 text-[10px] font-medium text-[#8AB8A3] tabular-nums">
                          {group.completedCount}/{group.topics.length}
                        </span>
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() =>
                            setEditingSection({
                              oldName: group.sectionName,
                              value: group.sectionName,
                            })
                          }
                          aria-label={`Rename group ${group.sectionName}`}
                          className="flex h-7 w-7 items-center justify-center rounded-lg text-[#7E8B85] active:bg-[#18221E] active:text-[#E4E8E6]"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setDeletingSection({
                              sectionName: group.sectionName,
                              topicCount: group.topics.length,
                            })
                          }
                          aria-label={`Delete group ${group.sectionName}`}
                          className="flex h-7 w-7 items-center justify-center rounded-lg text-[#7E8B85] active:bg-[#D46A6A]/15 active:text-[#D46A6A]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {!collapsed && (
                      <div className="divide-y divide-[#1E2623]/80 border-t border-[#1E2623]">
                        {group.topics.map((topic) => {
                          const linkedCount =
                            linkedTaskCountByTopic.get(topic.id) ?? 0;
                          return (
                            <div
                              key={topic.id}
                              data-testid={`mobile-topic-row-${topic.id}`}
                              className={cn(
                                'flex items-stretch transition-colors',
                                topic.is_completed ? 'bg-[#0D1310]' : 'bg-[#0D1210]',
                              )}
                            >
                              {/* Left Tap Target: Toggle Completion Only */}
                              <button
                                type="button"
                                data-testid={`mobile-topic-check-${topic.id}`}
                                onClick={() => void toggleTopic(topic.id)}
                                aria-pressed={topic.is_completed}
                                aria-label={
                                  topic.is_completed
                                    ? `Mark ${topic.title} incomplete`
                                    : `Complete ${topic.title}`
                                }
                                className="flex w-12 shrink-0 items-center justify-center border-r border-[#1E2623]/60 active:bg-[#16201C]"
                              >
                                <span
                                  className={cn(
                                    'flex h-5 w-5 items-center justify-center rounded-md border transition-all',
                                    topic.is_completed
                                      ? 'border-[#6FA38C] bg-[#4F7766] text-white'
                                      : 'border-[#3A4741] bg-[#0A0E0C]',
                                  )}
                                >
                                  {topic.is_completed && (
                                    <Check className="h-3 w-3 stroke-[2.5]" />
                                  )}
                                </span>
                              </button>

                              {/* Right Tap Target: Open Topic Detail Sheet */}
                              <button
                                type="button"
                                data-testid={`mobile-topic-body-${topic.id}`}
                                onClick={() => setSelectedTopicId(topic.id)}
                                aria-label={`Edit topic ${topic.title}`}
                                className="flex min-w-0 flex-1 items-center justify-between gap-2 px-3.5 py-3 text-left active:bg-[#141B18]"
                              >
                                <div className="min-w-0 flex-1">
                                  <p
                                    className={cn(
                                      'text-[13px] font-medium leading-snug break-words',
                                      topic.is_completed
                                        ? 'text-[#7E8B85] line-through'
                                        : 'text-[#E4E8E6]',
                                    )}
                                  >
                                    {topic.title}
                                  </p>
                                  {topic.progress_note ? (
                                    <p
                                      data-testid={`mobile-topic-note-preview-${topic.id}`}
                                      className="mt-1 flex items-center gap-1 text-[11px] text-[#7E8B85]"
                                    >
                                      <StickyNote className="h-3 w-3 shrink-0 text-[#8AB8A3]" />
                                      <span className="truncate">
                                        {topic.progress_note}
                                      </span>
                                    </p>
                                  ) : null}
                                  {linkedCount > 0 && (
                                    <span className="mt-1 inline-block rounded border border-[#1E2623] bg-[#131A17] px-1.5 py-0.5 text-[10px] text-[#8AB8A3] tabular-nums">
                                      {linkedCount}{' '}
                                      {linkedCount === 1 ? 'task' : 'tasks'}
                                    </span>
                                  )}
                                </div>
                                <ChevronRight className="h-4 w-4 shrink-0 text-[#5F6D66]" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Mindmap & Architecture Diagram */}
          <Suspense
            fallback={
              <section className="rounded-xl border border-[#1E2623] bg-[#0D1210] p-4">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[#7E8B85]">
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
        </div>
      )}

      {/* Folders Tab */}
      {activeTab === 'folders' && (
        <div className="space-y-3" data-testid="mobile-skill-folders-panel">
          {linkedFolders.length === 0 ? (
            <div className="rounded-xl border border-[#1E2623] bg-[#0D1210] px-4 py-6 text-center">
              <p className="text-xs font-medium text-[#E4E8E6]">
                No linked note folders
              </p>
              <p className="mt-1 text-[11px] text-[#7E8B85]">
                Link a Vault folder below for 1-tap access to your study notes.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {linkedFolders.map((folder) => {
                const count = noteCountByFolder.get(folder.id) ?? 0;
                const pathLabel = folderPathMap.get(folder.id) ?? folder.name;
                return (
                  <div
                    key={folder.id}
                    className="flex items-center gap-2 rounded-xl border border-[#1E2623] bg-[#0D1210] p-2.5"
                  >
                    <button
                      type="button"
                      onClick={() => handleOpenFolderInNotes(folder.id)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left active:opacity-80"
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#1E2623] bg-[#141A17] text-[#8AB8A3]">
                        <Folder className="h-4 w-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium text-[#E4E8E6]">
                          {pathLabel}
                        </p>
                        <p className="text-[11px] text-[#7E8B85] tabular-nums">
                          {count} {count === 1 ? 'note' : 'notes'}
                        </p>
                      </div>
                      <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[#8AB8A3]" />
                    </button>

                    <button
                      type="button"
                      onClick={() => void linkFolderToSkill(folder.id, null)}
                      aria-label={`Unlink ${folder.name}`}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#1E2623] bg-[#111614] text-[#7E8B85] active:text-[#f0a287]"
                    >
                      <Unlink className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Link Existing Folder Picker */}
          <div className="rounded-xl border border-[#1E2623] bg-[#0D1210] p-3 space-y-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-[#7E8B85]">
              <Link2 className="h-3.5 w-3.5 text-[#8AB8A3]" />
              Link Vault Folder
            </span>
            {unlinkableFolders.length === 0 ? (
              <p className="text-xs text-[#6E7D76]">
                All Vault folders are already linked to this skill.
              </p>
            ) : (
              <div className="flex items-center gap-2">
                <select
                  aria-label="Choose folder to link"
                  value={linkFolderId}
                  onChange={(e) => setLinkFolderId(e.target.value)}
                  className="h-9 min-w-0 flex-1 rounded-xl border border-[#1E2623] bg-[#0A0E0C] px-2.5 text-xs text-[#E4E8E6] outline-none focus:border-[#8AB8A3]/60"
                >
                  <option value="">Select a folder…</option>
                  {unlinkableFolders.map((folder) => (
                    <option key={folder.id} value={folder.id}>
                      {folderPathMap.get(folder.id) ?? folder.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!linkFolderId}
                  onClick={() => void handleLinkFolder()}
                  className="h-9 shrink-0 rounded-xl bg-[#6E9E88] px-3.5 text-xs font-semibold text-[#0A0E0C] disabled:opacity-40"
                >
                  Link
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tasks Tab */}
      {activeTab === 'tasks' && (
        <div className="space-y-3" data-testid="mobile-skill-tasks-panel">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => {
                setEditingTask(null);
                setTaskSheetOpen(true);
              }}
              data-testid="mobile-skill-new-task-btn"
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#d97757] px-3 text-xs font-semibold text-[#0A0E0C] active:scale-95 transition-transform"
            >
              <Plus className="h-3.5 w-3.5 stroke-[2.25]" />
              <span>New Linked Task</span>
            </button>
          </div>

          {linkedTasks.length === 0 ? (
            <div className="rounded-xl border border-[#1E2623] bg-[#0D1210] px-4 py-6 text-center">
              <p className="text-xs font-medium text-[#E4E8E6]">
                No tasks linked to {skill.name}
              </p>
              <p className="mt-1 text-[11px] text-[#7E8B85]">
                Create a task above or from any topic in the Checklist tab.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {linkedTasks.map((task) => {
                const isDone = task.status === 'done';
                const visualDone = isVisuallyDone(task.id, isDone);
                const linkedTopic = task.topic_id
                  ? skillTopics.find((tp) => tp.id === task.topic_id)
                  : null;
                return (
                  <div
                    key={task.id}
                    className={cn(
                      'flex items-center gap-1.5 rounded-xl border border-[#1E2623] bg-[#0D1210] pr-2 py-1.5',
                      isSettling(task.id) && 'nexus-task-settling',
                    )}
                  >
                    <AnimatedTaskCheckbox
                      checked={visualDone}
                      ariaLabel={
                        visualDone
                          ? `Reopen ${task.title}`
                          : `Complete ${task.title}`
                      }
                      onToggle={() => handleToggle(task.id, isDone)}
                      size="touch"
                    />

                    <button
                      type="button"
                      onClick={() => {
                        setEditingTask(task);
                        setTaskSheetOpen(true);
                      }}
                      className="min-w-0 flex-1 py-1.5 text-left"
                    >
                      <p
                        className={cn(
                          'text-sm font-medium leading-snug break-words',
                          visualDone ? 'text-[#7E8B85]' : 'text-[#E4E8E6]',
                        )}
                      >
                        <AnimatedTaskTitle
                          title={task.title}
                          struck={visualDone}
                        />
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        {linkedTopic && (
                          <span className="rounded border border-[#1E2623] bg-[#161D1A] px-1.5 py-0.5 text-[10px] text-[#8AB8A3]">
                            {linkedTopic.title}
                          </span>
                        )}
                        {task.dueDate && (
                          <span className="rounded border border-[#1E2623] bg-[#111614] px-1.5 py-0.5 text-[10px] text-[#7E8B85] tabular-nums">
                            {task.dueDate}
                          </span>
                        )}
                      </div>
                    </button>

                    {!isDone && (
                      <button
                        type="button"
                        onClick={() => {
                          launchForTask(task);
                          navigate('/focus');
                        }}
                        aria-label={`Focus on ${task.title}`}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#8AB8A3] active:bg-[#18221E]"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Topic Bottom Sheet */}
      <MobileSkillTopicSheet
        open={Boolean(selectedTopic)}
        skill={skill}
        topic={selectedTopic}
        existingSections={existingSections}
        onClose={() => setSelectedTopicId(null)}
        onNavigateToNotes={handleOpenFolderInNotes}
        onStartFocus={(task) => {
          launchForTask(task);
          navigate('/focus');
        }}
      />

      {/* Delete Syllabus Group Confirmation */}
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

      {/* Skill Edit Modal */}
      <SkillEditorDialog
        open={editSkillOpen}
        skill={skill}
        onSave={async (payload) => {
          await updateSkill(skill.id, payload);
        }}
        onDelete={async (id) => {
          await deleteSkill(id);
          navigate('/skills', { replace: true });
        }}
        onClose={() => setEditSkillOpen(false)}
      />

      {/* Mobile Task Create / Edit Sheet */}
      <MobileTaskEditSheet
        open={taskSheetOpen}
        task={editingTask}
        defaultSkillId={skill.id}
        onClose={() => {
          setTaskSheetOpen(false);
          setEditingTask(null);
        }}
      />
    </div>
  );
}
