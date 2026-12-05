import { useEffect, useMemo, useState } from 'react';
import {
  CheckSquare,
  ChevronRight,
  Clock,
  GraduationCap,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useFocusStore } from '@/features/focus/stores/useFocusStore';
import { SkillEditorDialog } from '@/features/skills/components/SkillEditorDialog';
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
import { useTasksStore } from '@/features/tasks/stores/useTasksStore';
import { cn } from '@/utils/cn';

export interface MobileSkillsViewProps {
  externalCreateOpen?: boolean;
  onCloseExternalCreate?: () => void;
}

/**
 * Compact mobile Skills overview featuring search, progress bars, linked task &
 * focus stats, and integration with the mobile shell's `+` FAB.
 */
export function MobileSkillsView({
  externalCreateOpen = false,
  onCloseExternalCreate,
}: MobileSkillsViewProps) {
  const navigate = useNavigate();

  const skills = useSkillStore((s) => s.skills);
  const topics = useSkillStore((s) => s.topics);
  const skillsInitialized = useSkillStore((s) => s.initialized);
  const loadSkills = useSkillStore((s) => s.loadSkills);
  const createSkill = useSkillStore((s) => s.createSkill);

  const tasks = useTasksStore((s) => s.tasks);
  const tasksInitialized = useTasksStore((s) => s.initialized);
  const initializeTasks = useTasksStore((s) => s.initialize);

  const sessions = useFocusStore((s) => s.sessions);
  const focusInitialized = useFocusStore((s) => s.initialized);
  const initializeFocus = useFocusStore((s) => s.initialize);

  const [searchQuery, setSearchQuery] = useState('');
  const [createOpen, setCreateOpen] = useState(false);

  useEffect(() => {
    if (externalCreateOpen) {
      setCreateOpen(true);
    }
  }, [externalCreateOpen]);

  useEffect(() => {
    if (!skillsInitialized) void loadSkills();
  }, [skillsInitialized, loadSkills]);

  useEffect(() => {
    if (!tasksInitialized) void initializeTasks();
  }, [tasksInitialized, initializeTasks]);

  useEffect(() => {
    if (!focusInitialized) void initializeFocus();
  }, [focusInitialized, initializeFocus]);

  const activeTasksCountBySkill = useMemo(() => {
    const map = new Map<string, number>();
    for (const task of tasks) {
      if (task.deletedAt || task.status === 'done' || !task.skill_id) continue;
      map.set(task.skill_id, (map.get(task.skill_id) ?? 0) + 1);
    }
    return map;
  }, [tasks]);

  const filteredSkills = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return skills;
    return skills.filter(
      (sk) =>
        sk.name.toLowerCase().includes(q) ||
        (sk.description ?? '').toLowerCase().includes(q),
    );
  }, [skills, searchQuery]);

  const handleCloseCreate = () => {
    setCreateOpen(false);
    onCloseExternalCreate?.();
  };

  return (
    <div
      className="flex h-full flex-col bg-[#0A0E0C]"
      data-testid="mobile-skills-view"
    >
      {/* Header + Search */}
      <div className="shrink-0 border-b border-[#1E2623] bg-[#0A0E0C] px-4 pt-3 pb-3 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h1 className="font-['Plus_Jakarta_Sans',sans-serif] text-xl font-semibold tracking-tight text-[#E4E8E6]">
              Skills
            </h1>
            <p className="mt-0.5 text-xs tabular-nums text-[#7E8B85]">
              {skills.length === 0
                ? 'Track courses & learning syllabi'
                : `${skills.length} active ${skills.length === 1 ? 'skill' : 'skills'}`}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            data-testid="mobile-new-skill-btn"
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-[#6E9E88] px-3 text-xs font-semibold text-[#0A0E0C] shadow-sm active:scale-95 transition-transform"
          >
            <Plus className="h-3.5 w-3.5 stroke-[2.25]" />
            <span>New Skill</span>
          </button>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6E7D76]" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search skills or syllabi…"
            aria-label="Search skills"
            className="h-9 w-full rounded-xl border border-[#1E2623] bg-[#0D1210] pl-8 pr-8 text-xs text-[#E4E8E6] placeholder:text-[#6E7D76] outline-none focus:border-[#8AB8A3]/60"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-[#7E8B85]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Skill List */}
      <div className="flex-1 overflow-y-auto px-4 pt-3 pb-24">
        {skills.length === 0 ? (
          <div className="rounded-xl border border-[#1E2623] bg-[#0D1210] px-5 py-10 text-center">
            <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full border border-[#1E2623] bg-[#141A17] text-[#8AB8A3]">
              <GraduationCap className="h-5 w-5" />
            </div>
            <p className="text-sm font-medium text-[#E4E8E6]">No skills yet</p>
            <p className="mt-1 text-xs text-[#7E8B85]">
              Create a syllabus for DSA, Signals &amp; Systems, or any subject to link topics, notes, and tasks.
            </p>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-[#6E9E88] px-4 py-2 text-xs font-semibold text-[#0A0E0C] active:scale-95 transition-transform"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Create First Skill</span>
            </button>
          </div>
        ) : filteredSkills.length === 0 ? (
          <div className="rounded-xl border border-[#1E2623] bg-[#0D1210] px-4 py-8 text-center text-xs text-[#7E8B85]">
            No skills match &ldquo;{searchQuery}&rdquo;.
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredSkills.map((skill) => {
              const progress = computeSkillProgress(topics, skill.id);
              const activeTasks = activeTasksCountBySkill.get(skill.id) ?? 0;
              const focusMinutes = computeSkillFocusMinutes(
                tasks,
                sessions,
                skill.id,
              );
              const colorMeta = getSkillColorMeta(skill.color);
              const Icon = getSkillIcon(skill.icon);

              return (
                <button
                  key={skill.id}
                  type="button"
                  data-testid={`mobile-skill-card-${skill.id}`}
                  onClick={() => navigate(`/skills/${skill.id}`)}
                  className="w-full rounded-xl border border-[#1E2623] bg-[#0D1210] p-3.5 text-left transition-colors active:bg-[#141B18]"
                >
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
                        <h2 className="truncate text-sm font-semibold text-[#E4E8E6]">
                          {skill.name}
                        </h2>
                        {skill.description && (
                          <p className="mt-0.5 line-clamp-1 text-xs text-[#7E8B85]">
                            {skill.description}
                          </p>
                        )}
                      </div>
                    </div>

                    <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-[#5F6D66]" />
                  </div>

                  {/* Progress Bar */}
                  <div className="mt-3 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] tabular-nums">
                      <span className="text-[#9BA8A2]">
                        {progress.completed}/{progress.total} topics
                      </span>
                      <span className="font-semibold text-[#E4E8E6]">
                        {progress.percentage}%
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#18201D]">
                      <div
                        className={cn(
                          'h-full rounded-full transition-all duration-300',
                          colorMeta.barClass,
                        )}
                        style={{ width: `${progress.percentage}%` }}
                      />
                    </div>
                  </div>

                  {/* Footer Metadata */}
                  <div className="mt-2.5 flex items-center gap-3 text-[11px] text-[#7E8B85] tabular-nums">
                    <span className="inline-flex items-center gap-1">
                      <CheckSquare className="h-3 w-3 text-[#d97757]" />
                      {activeTasks} active
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3 text-[#8AB8A3]" />
                      {formatFocusHours(focusMinutes)}
                      {skill.target_hours ? ` / ${skill.target_hours}h` : ''}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <SkillEditorDialog
        open={createOpen}
        skill={null}
        onSave={async (payload) => {
          const created = await createSkill(payload);
          handleCloseCreate();
          navigate(`/skills/${created.id}`);
        }}
        onClose={handleCloseCreate}
      />
    </div>
  );
}
