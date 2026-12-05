import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Check,
  CheckSquare,
  ExternalLink,
  Folder,
  Play,
  Plus,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import { useNotesStore } from '@/features/notes/stores/useNotesStore';
import { useSkillStore } from '@/features/skills/useSkillStore';
import { useTasksStore } from '@/features/tasks/stores/useTasksStore';
import type {
  SkillRecord,
  SkillTopicRecord,
  TaskRecord,
} from '@/services';
import { cn } from '@/utils/cn';

export interface MobileSkillTopicSheetProps {
  open: boolean;
  skill: SkillRecord;
  topic: SkillTopicRecord | null;
  existingSections: readonly string[];
  onClose: () => void;
  onNavigateToNotes: (folderId: string) => void;
  onStartFocus: (task: TaskRecord) => void;
}

/**
 * Mobile bottom sheet for editing a syllabus topic's title and section, toggling
 * completion, spawning/managing linked Tasks, and jumping to linked Vault folders.
 */
export function MobileSkillTopicSheet({
  open,
  skill,
  topic,
  existingSections,
  onClose,
  onNavigateToNotes,
  onStartFocus,
}: MobileSkillTopicSheetProps) {
  const topics = useSkillStore((s) => s.topics);
  const toggleTopic = useSkillStore((s) => s.toggleTopic);
  const updateTopic = useSkillStore((s) => s.updateTopic);
  const deleteTopic = useSkillStore((s) => s.deleteTopic);

  const tasks = useTasksStore((s) => s.tasks);
  const createTask = useTasksStore((s) => s.createTask);
  const toggleTaskCompleted = useTasksStore((s) => s.toggleCompleted);

  const folders = useNotesStore((s) => s.folders);
  const notes = useNotesStore((s) => s.notes);

  const liveTopic = useMemo(
    () => (topic ? topics.find((t) => t.id === topic.id) ?? topic : null),
    [topics, topic],
  );

  const [title, setTitle] = useState('');
  const [sectionName, setSectionName] = useState('');
  const [progressNote, setProgressNote] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [createdTaskNotice, setCreatedTaskNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open || !liveTopic) return;
    setTitle(liveTopic.title);
    setSectionName(liveTopic.section_name);
    setProgressNote(liveTopic.progress_note ?? '');
    setConfirmDelete(false);
    setCreatedTaskNotice(null);
    setErrorMsg(null);
  }, [open, liveTopic?.id]);

  const linkedTasks = useMemo(
    () =>
      liveTopic
        ? tasks.filter((t) => !t.deletedAt && t.topic_id === liveTopic.id)
        : [],
    [tasks, liveTopic],
  );

  const linkedFolders = useMemo(
    () => folders.filter((f) => !f.deletedAt && f.skill_id === skill.id),
    [folders, skill.id],
  );

  const noteCountByFolder = useMemo(() => {
    const map = new Map<string, number>();
    for (const note of notes) {
      if (note.deletedAt || !note.folderId) continue;
      map.set(note.folderId, (map.get(note.folderId) ?? 0) + 1);
    }
    return map;
  }, [notes]);

  if (!open || !liveTopic) return null;

  const isCompleted = liveTopic.is_completed;

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setErrorMsg('Topic title is required.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      await updateTopic(liveTopic.id, {
        title: trimmedTitle,
        section_name: sectionName.trim() || 'General',
        progress_note: progressNote.trim() || null,
      });
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to save topic.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateLinkedTask = async () => {
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const created = await createTask({
        title: title.trim() || liveTopic.title,
        status: 'todo',
        priority: 'medium',
        skill_id: skill.id,
        topic_id: liveTopic.id,
      });
      setCreatedTaskNotice(`Task "${created.title}" created.`);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to create task.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    setSubmitting(true);
    try {
      await deleteTopic(liveTopic.id);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col justify-end bg-[#050706]/75 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={`Topic details: ${liveTopic.title}`}
      data-testid="mobile-skill-topic-sheet"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88dvh] w-full flex-col rounded-t-2xl border-t border-[#1E2623] bg-[#0F1412] text-[#E4E8E6] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drag Handle + Header */}
        <div className="shrink-0 border-b border-[#1E2623] px-4 pt-2.5 pb-3">
          <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-[#2A332F]" />
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] font-medium uppercase tracking-wider text-[#7E8B85] truncate">
                {skill.name}
              </p>
              <h2 className="text-sm font-semibold text-[#E4E8E6] truncate">
                Edit Topic
              </h2>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void toggleTopic(liveTopic.id)}
                aria-pressed={isCompleted}
                data-testid="mobile-topic-sheet-toggle"
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
                  isCompleted
                    ? 'border-[#6FA38C]/55 bg-[#4F7766]/25 text-[#8AB8A3]'
                    : 'border-[#1E2623] bg-[#141A17] text-[#9BA8A2]',
                )}
              >
                <Check className="h-3.5 w-3.5" />
                <span>{isCompleted ? 'Completed' : 'Mark Done'}</span>
              </button>

              <button
                type="button"
                onClick={onClose}
                aria-label="Close topic sheet"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[#7E8B85] active:bg-[#18221E]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>

        <form
          onSubmit={(e) => void handleSave(e)}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3.5">
            {errorMsg && (
              <p
                role="alert"
                className="rounded-xl border border-[#d97757]/40 bg-[#d97757]/10 px-3 py-2 text-xs text-[#f0a287]"
              >
                {errorMsg}
              </p>
            )}

            {createdTaskNotice && (
              <p
                role="status"
                className="rounded-xl border border-[#6E9E88]/40 bg-[#6E9E88]/12 px-3 py-2 text-xs text-[#8AB8A3]"
              >
                {createdTaskNotice}
              </p>
            )}

            {/* Topic Title & Section */}
            <div className="space-y-2.5">
              <div className="space-y-1">
                <label
                  htmlFor="mobile-topic-title"
                  className="text-[11px] font-medium uppercase tracking-wider text-[#7E8B85]"
                >
                  Topic Title
                </label>
                <input
                  id="mobile-topic-title"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Topic name"
                  className="h-10 w-full rounded-xl border border-[#1E2623] bg-[#0A0E0C] px-3 text-sm font-medium text-[#E4E8E6] placeholder:text-[#6E7D76] outline-none focus:border-[#8AB8A3]/60"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="mobile-topic-section"
                  className="text-[11px] font-medium uppercase tracking-wider text-[#7E8B85]"
                >
                  Section / Chapter
                </label>
                <input
                  id="mobile-topic-section"
                  type="text"
                  value={sectionName}
                  onChange={(e) => setSectionName(e.target.value)}
                  placeholder="General"
                  className="h-9 w-full rounded-xl border border-[#1E2623] bg-[#0A0E0C] px-3 text-xs text-[#E4E8E6] placeholder:text-[#6E7D76] outline-none focus:border-[#8AB8A3]/60"
                />
                {existingSections.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {existingSections.map((sec) => {
                      const active = sectionName.trim() === sec;
                      return (
                        <button
                          key={sec}
                          type="button"
                          onClick={() => setSectionName(sec)}
                          className={cn(
                            'rounded-full border px-2.5 py-0.5 text-[11px] transition-colors',
                            active
                              ? 'border-[#8AB8A3]/45 bg-[#18221E] text-[#8AB8A3] font-medium'
                              : 'border-[#1E2623] bg-[#0A0E0C] text-[#7E8B85]',
                          )}
                        >
                          {sec}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Progress Note / Checkpoint */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="mobile-topic-progress-note"
                    className="inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-[#7E8B85]"
                  >
                    <StickyNote className="h-3.5 w-3.5 text-[#8AB8A3]" />
                    Progress Note
                  </label>
                  {progressNote.trim() && (
                    <button
                      type="button"
                      onClick={() => setProgressNote('')}
                      className="text-[11px] text-[#8AB8A3] hover:underline"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <textarea
                  id="mobile-topic-progress-note"
                  rows={3}
                  value={progressNote}
                  onChange={(e) => setProgressNote(e.target.value)}
                  data-testid="mobile-topic-progress-note"
                  placeholder="Where did you leave off? (e.g. Done slide 1-20, need to practice ROC exercises)"
                  className="w-full resize-none rounded-xl border border-[#1E2623] bg-[#0A0E0C] p-3 text-xs leading-relaxed text-[#E4E8E6] placeholder:text-[#6E7D76] outline-none focus:border-[#8AB8A3]/60"
                />
              </div>
            </div>

            {/* Linked Tasks */}
            <div className="space-y-2 rounded-xl border border-[#1E2623] bg-[#0A0E0C] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-[#7E8B85]">
                  <CheckSquare className="h-3.5 w-3.5 text-[#d97757]" />
                  Linked Tasks ({linkedTasks.length})
                </span>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleCreateLinkedTask()}
                  data-testid="mobile-topic-create-task"
                  className="inline-flex items-center gap-1 rounded-full border border-[#6E9E88]/40 bg-[#18221E] px-2.5 py-1 text-[11px] font-medium text-[#8AB8A3] active:bg-[#1E2C27] disabled:opacity-50"
                >
                  <Plus className="h-3 w-3" />
                  <span>Create Linked Task</span>
                </button>
              </div>

              {linkedTasks.length === 0 ? (
                <p className="text-xs text-[#6E7D76]">
                  No tasks linked to this topic yet.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {linkedTasks.map((t) => {
                    const done = t.status === 'done';
                    return (
                      <div
                        key={t.id}
                        className="flex items-center gap-2 rounded-lg border border-[#1E2623] bg-[#111614] px-2.5 py-2"
                      >
                        <button
                          type="button"
                          onClick={() => void toggleTaskCompleted(t.id)}
                          aria-label={done ? `Reopen ${t.title}` : `Complete ${t.title}`}
                          className={cn(
                            'flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors',
                            done
                              ? 'border-[#6FA38C] bg-[#4F7766] text-white'
                              : 'border-[#3A4741] bg-[#0A0E0C]',
                          )}
                        >
                          {done && <Check className="h-3 w-3 stroke-[2.5]" />}
                        </button>
                        <span
                          className={cn(
                            'min-w-0 flex-1 truncate text-xs font-medium',
                            done ? 'text-[#7E8B85] line-through' : 'text-[#E4E8E6]',
                          )}
                        >
                          {t.title}
                        </span>
                        {!done && (
                          <button
                            type="button"
                            onClick={() => {
                              onStartFocus(t);
                              onClose();
                            }}
                            aria-label={`Focus on ${t.title}`}
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#8AB8A3] active:bg-[#18221E]"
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

            {/* Linked Vault Folders */}
            <div className="space-y-2 rounded-xl border border-[#1E2623] bg-[#0A0E0C] p-3">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-[#7E8B85]">
                <Folder className="h-3.5 w-3.5 text-[#8AB8A3]" />
                Linked Note Folders ({linkedFolders.length})
              </span>

              {linkedFolders.length === 0 ? (
                <p className="text-xs text-[#6E7D76]">
                  Link a folder in the Folders tab to jump straight to study notes.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {linkedFolders.map((folder) => (
                    <button
                      key={folder.id}
                      type="button"
                      onClick={() => {
                        onNavigateToNotes(folder.id);
                        onClose();
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-lg border border-[#1E2623] bg-[#111614] px-2.5 py-2 text-left active:bg-[#18221E]"
                    >
                      <span className="min-w-0 truncate text-xs font-medium text-[#E4E8E6]">
                        {folder.name}
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-[#8AB8A3]">
                        <span>{noteCountByFolder.get(folder.id) ?? 0} notes</span>
                        <ExternalLink className="h-3 w-3" />
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Bottom Action Bar */}
          <div className="shrink-0 border-t border-[#1E2623] bg-[#0A0E0C] px-4 py-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
            {confirmDelete ? (
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-[#f0a287]">Delete this topic?</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="h-9 rounded-xl border border-[#1E2623] px-3 text-xs font-medium text-[#9BA8A2]"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleDelete()}
                    className="h-9 rounded-xl bg-[#d97757] px-3.5 text-xs font-semibold text-[#0A0E0C]"
                  >
                    Confirm Delete
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  aria-label="Delete topic"
                  className="flex h-10 items-center gap-1.5 rounded-xl border border-[#1E2623] bg-[#111614] px-3.5 text-xs font-medium text-[#9BA8A2] active:text-[#f0a287]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Delete</span>
                </button>

                <button
                  type="submit"
                  disabled={submitting || !title.trim()}
                  className="h-10 flex-1 rounded-xl bg-[#6E9E88] text-xs font-semibold text-[#0A0E0C] disabled:opacity-40 active:scale-[0.99] transition-transform"
                >
                  {submitting ? 'Saving…' : 'Save Changes'}
                </button>
              </div>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
