import { useEffect, useMemo, useState } from 'react';
import {
  CheckSquare,
  Clock,
  GraduationCap,
  Pencil,
  Plus,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingState } from '@/components/common/LoadingState';
import { PageHeader } from '@/components/common/PageHeader';
import { Button } from '@/components/ui/button';
import { useFocusStore } from '@/features/focus/stores/useFocusStore';
import { useNotesStore } from '@/features/notes/stores/useNotesStore';
import { useTasksStore } from '@/features/tasks/stores/useTasksStore';
import type { SkillRecord } from '@/services';
import { cn } from '@/utils/cn';
import { SkillEditorDialog } from './components/SkillEditorDialog';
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

/**
 * Desktop overview workspace displaying all learning Skills as minimalist
 * progress cards with syllabus completion, active task counts, and focus hours.
 */
export function SkillsOverviewPage() {
  const skills = useSkillStore((s) => s.skills);
  const topics = useSkillStore((s) => s.topics);
  const initialized = useSkillStore((s) => s.initialized);
  const loading = useSkillStore((s) => s.loading);
  const loadSkills = useSkillStore((s) => s.loadSkills);
  const createSkill = useSkillStore((s) => s.createSkill);
  const updateSkill = useSkillStore((s) => s.updateSkill);
  const deleteSkill = useSkillStore((s) => s.deleteSkill);

  const tasks = useTasksStore((s) => s.tasks);
  const initializeTasks = useTasksStore((s) => s.initialize);
  const sessions = useFocusStore((s) => s.sessions);
  const initializeFocus = useFocusStore((s) => s.initialize);
  const initializeNotes = useNotesStore((s) => s.initialize);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editingSkill, setEditingSkill] = useState<SkillRecord | null>(null);

  useEffect(() => {
    void loadSkills();
    void initializeTasks();
    void initializeFocus();
    void initializeNotes();
  }, [loadSkills, initializeTasks, initializeFocus, initializeNotes]);

  const totalTopicsCount = useMemo(
    () => topics.filter((t) => !t.deleted_at).length,
    [topics],
  );
  const completedTopicsCount = useMemo(
    () => topics.filter((t) => !t.deleted_at && t.is_completed).length,
    [topics],
  );

  if (loading && !initialized) {
    return <LoadingState label="Loading skills…" />;
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Skills"
        subtitle={`${skills.length} skill${skills.length === 1 ? '' : 's'} · ${completedTopicsCount}/${totalTopicsCount} topics completed`}
        actions={
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setEditingSkill(null);
              setEditorOpen(true);
            }}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>New Skill</span>
          </Button>
        }
      />

      {skills.length === 0 ? (
        <EmptyState
          icon={GraduationCap}
          title="No skills tracked yet"
          description="Create a skill for DSA, Signals & Systems, Math, or any subject to organize your syllabus, folders, tasks, and focus sessions."
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setEditingSkill(null);
                setEditorOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Create first skill</span>
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {skills.map((skill) => {
            const Icon = getSkillIcon(skill.icon);
            const colorMeta = getSkillColorMeta(skill.color);
            const progress = computeSkillProgress(topics, skill.id);
            const focusMinutes = computeSkillFocusMinutes(
              tasks,
              sessions,
              skill.id,
            );
            const activeTaskCount = tasks.filter(
              (t) =>
                !t.deletedAt && t.status !== 'done' && t.skill_id === skill.id,
            ).length;

            return (
              <article
                key={skill.id}
                data-testid={`skill-card-${skill.id}`}
                className="group relative flex flex-col justify-between rounded-xl border border-border bg-card p-5 transition-colors duration-150 hover:border-ring/60 [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210] [.forest_&]:hover:border-[#2C3732]"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <Link
                      to={`/skills/${skill.id}`}
                      className="flex min-w-0 flex-1 items-center gap-3"
                    >
                      <span
                        className={cn(
                          'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border',
                          colorMeta.iconClass,
                        )}
                      >
                        <Icon className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <h2 className="truncate text-sm font-semibold text-foreground [.forest_&]:text-[#E4E8E6]">
                          {skill.name}
                        </h2>
                        <p className="text-[11px] text-muted-foreground tabular-nums">
                          {progress.completed}/{progress.total} topics
                        </p>
                      </div>
                    </Link>

                    <button
                      type="button"
                      onClick={() => {
                        setEditingSkill(skill);
                        setEditorOpen(true);
                      }}
                      aria-label={`Edit ${skill.name}`}
                      title="Edit skill"
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 hover:bg-accent hover:text-foreground cursor-pointer"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>

                  {skill.description ? (
                    <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                      {skill.description}
                    </p>
                  ) : null}

                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center justify-between text-[11px] tabular-nums">
                      <span className="text-muted-foreground">Progress</span>
                      <span className="font-medium text-foreground">
                        {progress.percentage}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted/60 [.forest_&]:bg-[#1A221F]">
                      <div
                        className={cn(
                          'h-full rounded-full transition-[width] duration-200',
                          colorMeta.barClass,
                        )}
                        style={{ width: `${progress.percentage}%` }}
                      />
                    </div>
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-border/60 pt-3 text-xs text-muted-foreground [.forest_&]:border-[#1E2623]">
                  <span className="inline-flex items-center gap-1.5 tabular-nums">
                    <CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {activeTaskCount} active{' '}
                      {activeTaskCount === 1 ? 'task' : 'tasks'}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 tabular-nums">
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {formatFocusHours(focusMinutes)}
                      {skill.target_hours !== undefined
                        ? ` / ${skill.target_hours}h`
                        : ''}
                    </span>
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <SkillEditorDialog
        open={editorOpen}
        skill={editingSkill}
        onSave={async (payload) => {
          if (editingSkill) {
            await updateSkill(editingSkill.id, payload);
          } else {
            await createSkill(payload);
          }
        }}
        onDelete={deleteSkill}
        onClose={() => {
          setEditorOpen(false);
          setEditingSkill(null);
        }}
      />
    </div>
  );
}
