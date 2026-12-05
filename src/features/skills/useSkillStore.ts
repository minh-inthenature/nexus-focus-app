import { create } from 'zustand';
import { useFocusStore } from '@/features/focus/stores/useFocusStore';
import { useNotesStore } from '@/features/notes/stores/useNotesStore';
import { useTasksStore } from '@/features/tasks/stores/useTasksStore';
import {
  addTopic as repoAddTopic,
  createSkill as repoCreateSkill,
  deleteSkill as repoDeleteSkill,
  deleteTopic as repoDeleteTopic,
  deleteTopicSection as repoDeleteTopicSection,
  listSkills,
  listSkillTopics,
  renameTopicSection as repoRenameTopicSection,
  reorderTopics as repoReorderTopics,
  setFolderSkill,
  toggleTopic as repoToggleTopic,
  updateSkill as repoUpdateSkill,
  updateSkillMindmap as repoUpdateSkillMindmap,
  updateTopic as repoUpdateTopic,
  updateTopicNote as repoUpdateTopicNote,
  type CreateSkillInput,
  type CreateSkillTopicInput,
  type FocusSessionRecord,
  type SkillRecord,
  type SkillTopicRecord,
  type TaskRecord,
  type UpdateSkillPatch,
  type UpdateSkillTopicPatch,
} from '@/services';

export interface SkillProgressSummary {
  readonly completed: number;
  readonly total: number;
  readonly percentage: number;
}

interface SkillsStoreState {
  skills: SkillRecord[];
  topics: SkillTopicRecord[];
  initialized: boolean;
  loading: boolean;
  error: string | null;

  loadSkills: (force?: boolean) => Promise<void>;
  createSkill: (input: CreateSkillInput) => Promise<SkillRecord>;
  updateSkill: (skillId: string, patch: UpdateSkillPatch) => Promise<SkillRecord>;
  updateSkillMindmap: (
    skillId: string,
    mindmapData: Record<string, unknown> | null,
  ) => Promise<SkillRecord>;
  deleteSkill: (skillId: string) => Promise<void>;

  addTopic: (input: CreateSkillTopicInput) => Promise<SkillTopicRecord>;
  updateTopic: (
    topicId: string,
    patch: UpdateSkillTopicPatch,
  ) => Promise<SkillTopicRecord>;
  updateTopicNote: (
    topicId: string,
    note: string | null,
  ) => Promise<SkillTopicRecord>;
  toggleTopic: (topicId: string) => Promise<SkillTopicRecord>;
  deleteTopic: (topicId: string) => Promise<void>;
  renameTopicSection: (
    skillId: string,
    oldSectionName: string,
    newSectionName: string,
  ) => Promise<SkillTopicRecord[]>;
  deleteTopicSection: (
    skillId: string,
    sectionName: string,
    mode: 'move_to_general' | 'delete_all',
  ) => Promise<void>;
  reorderTopics: (
    skillId: string,
    orderedTopicIds: readonly string[],
  ) => Promise<SkillTopicRecord[]>;

  linkFolderToSkill: (folderId: string, skillId: string | null) => Promise<void>;
  linkTaskToSkill: (
    taskId: string,
    skillId: string | null,
    topicId?: string | null,
  ) => Promise<void>;

  getSkillProgress: (skillId: string) => SkillProgressSummary;
  getSkillFocusMinutes: (skillId: string) => number;
}

let inflightLoad: Promise<void> | null = null;

/**
 * Pure progress calculator for a Skill from its non-deleted syllabus topics.
 */
export function computeSkillProgress(
  topics: readonly SkillTopicRecord[],
  skillId: string,
): SkillProgressSummary {
  const activeTopics = topics.filter(
    (t) => t.skill_id === skillId && !t.deleted_at,
  );
  const total = activeTopics.length;
  if (total === 0) {
    return { completed: 0, total: 0, percentage: 0 };
  }
  const completed = activeTopics.filter((t) => t.is_completed).length;
  return {
    completed,
    total,
    percentage: Math.round((completed / total) * 100),
  };
}

/**
 * Pure aggregator summing completed Focus session minutes across all active Tasks
 * linked to `skillId`.
 */
export function computeSkillFocusMinutes(
  tasks: readonly TaskRecord[],
  sessions: readonly FocusSessionRecord[],
  skillId: string,
): number {
  const skillTaskIds = new Set(
    tasks
      .filter((t) => !t.deletedAt && t.skill_id === skillId)
      .map((t) => t.id),
  );
  if (skillTaskIds.size === 0) return 0;

  let total = 0;
  for (const session of sessions) {
    if (session.taskId && skillTaskIds.has(session.taskId)) {
      total += session.durationMinutes;
    }
  }
  return total;
}

/**
 * Local-first Zustand store managing learning Skills, syllabus topics, and
 * links to Vault folders, Tasks, and Focus sessions.
 */
export const useSkillStore = create<SkillsStoreState>((set, get) => ({
  skills: [],
  topics: [],
  initialized: false,
  loading: false,
  error: null,

  loadSkills: async (force = false) => {
    if (get().initialized && !force) return;
    if (inflightLoad && !force) return inflightLoad;

    set({ loading: !get().initialized });
    inflightLoad = (async () => {
      try {
        const [skills, topics] = await Promise.all([
          listSkills(),
          listSkillTopics(),
        ]);
        set({
          skills,
          topics,
          initialized: true,
          loading: false,
          error: null,
        });
      } catch (err) {
        set({
          loading: false,
          error: err instanceof Error ? err.message : 'Failed to load skills.',
        });
      } finally {
        inflightLoad = null;
      }
    })();

    return inflightLoad;
  },

  createSkill: async (input) => {
    const created = await repoCreateSkill(input);
    const [skills, topics] = await Promise.all([listSkills(), listSkillTopics()]);
    set({ skills, topics, initialized: true, error: null });
    return created;
  },

  updateSkill: async (skillId, patch) => {
    const updated = await repoUpdateSkill(skillId, patch);
    const skills = await listSkills();
    set({ skills, error: null });
    return updated;
  },

  updateSkillMindmap: async (skillId, mindmapData) => {
    const updated = await repoUpdateSkillMindmap(skillId, mindmapData);
    const skills = await listSkills();
    set({ skills, error: null });
    return updated;
  },

  deleteSkill: async (skillId) => {
    await repoDeleteSkill(skillId);
    const [skills, topics] = await Promise.all([listSkills(), listSkillTopics()]);
    set({ skills, topics, error: null });
  },

  addTopic: async (input) => {
    const created = await repoAddTopic(input);
    const topics = await listSkillTopics();
    set({ topics, error: null });
    return created;
  },

  updateTopic: async (topicId, patch) => {
    const updated = await repoUpdateTopic(topicId, patch);
    const topics = await listSkillTopics();
    set({ topics, error: null });
    return updated;
  },

  updateTopicNote: async (topicId, note) => {
    const updated = await repoUpdateTopicNote(topicId, note);
    const topics = await listSkillTopics();
    set({ topics, error: null });
    return updated;
  },

  toggleTopic: async (topicId) => {
    const updated = await repoToggleTopic(topicId);
    const topics = await listSkillTopics();
    set({ topics, error: null });
    return updated;
  },

  deleteTopic: async (topicId) => {
    await repoDeleteTopic(topicId);
    const topics = await listSkillTopics();
    set({ topics, error: null });
  },

  renameTopicSection: async (skillId, oldSectionName, newSectionName) => {
    const updated = await repoRenameTopicSection(
      skillId,
      oldSectionName,
      newSectionName,
    );
    const topics = await listSkillTopics();
    set({ topics, error: null });
    return updated;
  },

  deleteTopicSection: async (skillId, sectionName, mode) => {
    await repoDeleteTopicSection(skillId, sectionName, mode);
    const topics = await listSkillTopics();
    set({ topics, error: null });
  },

  reorderTopics: async (skillId, orderedTopicIds) => {
    const reordered = await repoReorderTopics(skillId, orderedTopicIds);
    const topics = await listSkillTopics();
    set({ topics, error: null });
    return reordered;
  },

  linkFolderToSkill: async (folderId, skillId) => {
    await setFolderSkill(folderId, skillId);
    await useNotesStore.getState().refreshVault();
  },

  linkTaskToSkill: async (taskId, skillId, topicId = null) => {
    await useTasksStore.getState().updateTask(taskId, {
      skill_id: skillId,
      topic_id: skillId ? topicId : null,
    });
  },

  getSkillProgress: (skillId) => computeSkillProgress(get().topics, skillId),

  getSkillFocusMinutes: (skillId) =>
    computeSkillFocusMinutes(
      useTasksStore.getState().tasks,
      useFocusStore.getState().sessions,
      skillId,
    ),
}));
