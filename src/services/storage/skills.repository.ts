import { getSupabaseClient } from '@/services/auth/supabase.client';
import {
  enqueueSyncChangeInTx,
  notifySyncQueueMutated,
} from '@/services/sync/syncQueue';
import { fetchAllSupabaseRowsForUser } from '@/services/sync/supabasePagination';
import { isLocalWorkspaceActive } from '@/stores/useWorkspaceStore';
import {
  localAddTopic,
  localCreateSkill,
  localDeleteSkill,
  localDeleteTopic,
  localDeleteTopicSection,
  localListSkillTopics,
  localListSkills,
  localRenameTopicSection,
  localReorderTopics,
  localToggleTopic,
  localUpdateSkill,
  localUpdateSkillMindmap,
  localUpdateTopic,
  localUpdateTopicNote,
} from './localWorkspace.repository';
import {
  createUuid,
  db,
  type SkillRecord,
  type SkillTopicRecord,
} from './db';

export interface CreateSkillInput {
  readonly name: string;
  readonly description?: string;
  readonly icon?: string;
  readonly color?: string;
  readonly target_hours?: number | null;
  readonly mindmap_data?: Record<string, unknown> | null;
  readonly order_index?: number;
}

export interface UpdateSkillPatch {
  readonly name?: string;
  readonly description?: string | null;
  readonly icon?: string;
  readonly color?: string;
  readonly target_hours?: number | null;
  readonly mindmap_data?: Record<string, unknown> | null;
  readonly order_index?: number;
}

export interface CreateSkillTopicInput {
  readonly skill_id: string;
  readonly section_name?: string;
  readonly title: string;
  readonly progress_note?: string | null;
  readonly is_completed?: boolean;
  readonly order_index?: number;
}

export interface UpdateSkillTopicPatch {
  readonly section_name?: string;
  readonly title?: string;
  readonly progress_note?: string | null;
  readonly is_completed?: boolean;
  readonly order_index?: number;
}

function normalizeProgressNote(
  value: string | null | undefined,
): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeTargetHours(value: number | null | undefined): number | undefined {
  if (value === null || value === undefined || !Number.isFinite(value) || value < 0) {
    return undefined;
  }
  return Math.round(value * 100) / 100;
}

function isMissingSkillsTableError(error: { code?: string; message?: string }): boolean {
  if (error.code === '42P01' || error.code === 'PGRST205') return true;
  if (error.code === '42703' || error.code === 'PGRST204') return false;
  const msg = error.message ?? '';
  return /relation .* does not exist|table .* does not exist|could not find the table/i.test(
    msg,
  );
}

/**
 * Lists all active (non-deleted) skills sorted by `order_index` ascending.
 */
export async function listSkills(): Promise<SkillRecord[]> {
  if (isLocalWorkspaceActive()) {
    return localListSkills();
  }
  const all = await db.skills.filter((s) => !s.deleted_at).toArray();
  return all.sort(
    (a, b) => a.order_index - b.order_index || a.created_at.localeCompare(b.created_at),
  );
}

/**
 * Lists active (non-deleted) skill topics, optionally scoped to one skill.
 */
export async function listSkillTopics(skillId?: string): Promise<SkillTopicRecord[]> {
  if (isLocalWorkspaceActive()) {
    return localListSkillTopics(skillId);
  }
  const rows = skillId
    ? await db.skill_topics
        .where('skill_id')
        .equals(skillId)
        .filter((t) => !t.deleted_at)
        .toArray()
    : await db.skill_topics.filter((t) => !t.deleted_at).toArray();

  return rows.sort(
    (a, b) => a.order_index - b.order_index || a.created_at.localeCompare(b.created_at),
  );
}

/**
 * Creates a new learning Skill in Dexie and atomically queues a `'skills'`
 * mutation in `sync_changes`.
 */
export async function createSkill(input: CreateSkillInput): Promise<SkillRecord> {
  if (isLocalWorkspaceActive()) {
    return localCreateSkill(input);
  }
  const name = input.name.trim();
  if (!name) {
    throw new Error('Skill name is required.');
  }

  const now = new Date().toISOString();
  const description = input.description?.trim() || undefined;
  const targetHours = normalizeTargetHours(input.target_hours);

  const created = await db.transaction(
    'rw',
    [db.skills, db.sync_changes],
    async () => {
      let nextOrderIndex = input.order_index;
      if (nextOrderIndex === undefined) {
        const existing = await db.skills.filter((s) => !s.deleted_at).toArray();
        nextOrderIndex =
          existing.length === 0
            ? 0
            : Math.max(...existing.map((s) => s.order_index)) + 1;
      }

      const skill: SkillRecord = {
        id: createUuid(),
        name,
        ...(description ? { description } : {}),
        icon: input.icon?.trim() || 'book-open',
        color: input.color?.trim() || 'sage',
        ...(targetHours !== undefined ? { target_hours: targetHours } : {}),
        ...(input.mindmap_data ? { mindmap_data: input.mindmap_data } : {}),
        order_index: nextOrderIndex,
        created_at: now,
        updated_at: now,
        deleted_at: null,
      };

      await db.skills.add(skill);
      await enqueueSyncChangeInTx('skills', skill.id, 'create', 1);
      return skill;
    },
  );

  notifySyncQueueMutated();
  return created;
}

/**
 * Updates an existing Skill in Dexie and queues a `'skills'` sync change.
 */
export async function updateSkill(
  skillId: string,
  patch: UpdateSkillPatch,
): Promise<SkillRecord> {
  if (isLocalWorkspaceActive()) {
    return localUpdateSkill(skillId, patch);
  }
  const updated = await db.transaction(
    'rw',
    [db.skills, db.sync_changes],
    async () => {
      const existing = await db.skills.get(skillId);
      if (!existing || existing.deleted_at) {
        throw new Error('Skill not found.');
      }

      const nextName =
        patch.name !== undefined ? patch.name.trim() || existing.name : existing.name;
      const nextDescription =
        patch.description === null
          ? undefined
          : patch.description !== undefined
            ? patch.description.trim() || undefined
            : existing.description;
      const nextTargetHours =
        patch.target_hours === null
          ? undefined
          : patch.target_hours !== undefined
            ? normalizeTargetHours(patch.target_hours)
            : existing.target_hours;
      const nextMindmapData =
        patch.mindmap_data === null
          ? undefined
          : patch.mindmap_data !== undefined
            ? patch.mindmap_data
            : existing.mindmap_data;

      const next: SkillRecord = {
        id: existing.id,
        name: nextName,
        ...(nextDescription ? { description: nextDescription } : {}),
        icon: patch.icon !== undefined ? patch.icon.trim() || existing.icon : existing.icon,
        color:
          patch.color !== undefined ? patch.color.trim() || existing.color : existing.color,
        ...(nextTargetHours !== undefined ? { target_hours: nextTargetHours } : {}),
        ...(nextMindmapData ? { mindmap_data: nextMindmapData } : {}),
        order_index:
          patch.order_index !== undefined ? patch.order_index : existing.order_index,
        created_at: existing.created_at,
        updated_at: new Date().toISOString(),
        deleted_at: null,
      };

      await db.skills.put(next);
      await enqueueSyncChangeInTx('skills', next.id, 'update', 1);
      return next;
    },
  );

  notifySyncQueueMutated();
  return updated;
}

/**
 * Updates only the mindmap / architecture scene JSON on a Skill.
 */
export async function updateSkillMindmap(
  skillId: string,
  mindmapData: Record<string, unknown> | null,
): Promise<SkillRecord> {
  if (isLocalWorkspaceActive()) {
    return localUpdateSkillMindmap(skillId, mindmapData);
  }
  return updateSkill(skillId, { mindmap_data: mindmapData });
}

/**
 * Soft-deletes a Skill (sets `deleted_at`) along with its active topics inside
 * a single atomic transaction with outbox sync entries.
 */
export async function deleteSkill(skillId: string): Promise<void> {
  if (isLocalWorkspaceActive()) {
    return localDeleteSkill(skillId);
  }
  await db.transaction(
    'rw',
    [db.skills, db.skill_topics, db.folders, db.tasks, db.sync_changes],
    async () => {
      const existing = await db.skills.get(skillId);
      if (!existing || existing.deleted_at) return;

      const now = new Date().toISOString();
      await db.skills.put({
        ...existing,
        updated_at: now,
        deleted_at: now,
      });
      await enqueueSyncChangeInTx('skills', skillId, 'delete', 1);

      const topics = await db.skill_topics
        .where('skill_id')
        .equals(skillId)
        .filter((t) => !t.deleted_at)
        .toArray();
      for (const topic of topics) {
        await db.skill_topics.put({
          ...topic,
          updated_at: now,
          deleted_at: now,
        });
        await enqueueSyncChangeInTx('skill_topics', topic.id, 'delete', 1);
      }

      // AUD-023: Clear dangling folder.skill_id and task.(skill_id, topic_id) links.
      const linkedFolders = await db.folders
        .filter((f) => !f.deletedAt && f.skill_id === skillId)
        .toArray();
      for (const folder of linkedFolders) {
        const nextRev = (folder.revision ?? 1) + 1;
        await db.folders.put({
          ...folder,
          skill_id: null,
          revision: nextRev,
          updatedAt: now,
        });
        await enqueueSyncChangeInTx('folder', folder.id, 'update', nextRev);
      }

      const linkedTasks = await db.tasks
        .filter((t) => !t.deletedAt && t.skill_id === skillId)
        .toArray();
      for (const task of linkedTasks) {
        const nextRev = task.revision + 1;
        await db.tasks.put({
          ...task,
          skill_id: null,
          topic_id: null,
          revision: nextRev,
          updatedAt: now,
        });
        await enqueueSyncChangeInTx('task', task.id, 'update', nextRev);
      }
    },
  );

  notifySyncQueueMutated();
}

/**
 * Adds a syllabus topic to a Skill with atomic `'skill_topics'` outbox tracking.
 */
export async function addTopic(
  input: CreateSkillTopicInput,
): Promise<SkillTopicRecord> {
  if (isLocalWorkspaceActive()) {
    return localAddTopic(input);
  }
  const title = input.title.trim();
  if (!title) {
    throw new Error('Topic title is required.');
  }

  const now = new Date().toISOString();
  const isCompleted = Boolean(input.is_completed);

  const created = await db.transaction(
    'rw',
    [db.skill_topics, db.sync_changes],
    async () => {
      let nextOrderIndex = input.order_index;
      if (nextOrderIndex === undefined) {
        const siblings = await db.skill_topics
          .where('skill_id')
          .equals(input.skill_id)
          .filter((t) => !t.deleted_at)
          .toArray();
        nextOrderIndex =
          siblings.length === 0
            ? 0
            : Math.max(...siblings.map((t) => t.order_index)) + 1;
      }

      const topic: SkillTopicRecord = {
        id: createUuid(),
        skill_id: input.skill_id,
        section_name: input.section_name?.trim() || 'General',
        title,
        progress_note: normalizeProgressNote(input.progress_note),
        is_completed: isCompleted,
        completed_at: isCompleted ? now : null,
        order_index: nextOrderIndex,
        created_at: now,
        updated_at: now,
        deleted_at: null,
      };

      await db.skill_topics.add(topic);
      await enqueueSyncChangeInTx('skill_topics', topic.id, 'create', 1);
      return topic;
    },
  );

  notifySyncQueueMutated();
  return created;
}

/**
 * Updates a syllabus topic and queues a `'skill_topics'` sync change.
 */
export async function updateTopic(
  topicId: string,
  patch: UpdateSkillTopicPatch,
): Promise<SkillTopicRecord> {
  if (isLocalWorkspaceActive()) {
    return localUpdateTopic(topicId, patch);
  }
  const updated = await db.transaction(
    'rw',
    [db.skill_topics, db.sync_changes],
    async () => {
      const existing = await db.skill_topics.get(topicId);
      if (!existing || existing.deleted_at) {
        throw new Error('Topic not found.');
      }

      const now = new Date().toISOString();
      const nextCompleted =
        patch.is_completed !== undefined ? patch.is_completed : existing.is_completed;
      const nextCompletedAt =
        nextCompleted
          ? existing.is_completed
            ? existing.completed_at ?? now
            : now
          : null;

      const next: SkillTopicRecord = {
        id: existing.id,
        skill_id: existing.skill_id,
        section_name:
          patch.section_name !== undefined
            ? patch.section_name.trim() || 'General'
            : existing.section_name,
        title:
          patch.title !== undefined
            ? patch.title.trim() || existing.title
            : existing.title,
        progress_note:
          patch.progress_note !== undefined
            ? normalizeProgressNote(patch.progress_note)
            : (existing.progress_note ?? null),
        is_completed: nextCompleted,
        completed_at: nextCompletedAt,
        order_index:
          patch.order_index !== undefined ? patch.order_index : existing.order_index,
        created_at: existing.created_at,
        updated_at: now,
        deleted_at: null,
      };

      await db.skill_topics.put(next);
      await enqueueSyncChangeInTx('skill_topics', next.id, 'update', 1);
      return next;
    },
  );

  notifySyncQueueMutated();
  return updated;
}

/**
 * Updates only the lightweight checkpoint/progress note on a syllabus topic
 * inside an atomic Dexie transaction and queues a `'skill_topics'` sync change.
 */
export async function updateTopicNote(
  topicId: string,
  note: string | null,
): Promise<SkillTopicRecord> {
  if (isLocalWorkspaceActive()) {
    return localUpdateTopicNote(topicId, note);
  }
  return updateTopic(topicId, { progress_note: note });
}

/**
 * Toggles completion state of a syllabus topic atomically.
 */
export async function toggleTopic(topicId: string): Promise<SkillTopicRecord> {
  if (isLocalWorkspaceActive()) {
    return localToggleTopic(topicId);
  }
  const existing = await db.skill_topics.get(topicId);
  if (!existing || existing.deleted_at) {
    throw new Error('Topic not found.');
  }
  return updateTopic(topicId, { is_completed: !existing.is_completed });
}

/**
 * Soft-deletes a syllabus topic with `'skill_topics'` outbox tracking.
 */
export async function deleteTopic(topicId: string): Promise<void> {
  if (isLocalWorkspaceActive()) {
    return localDeleteTopic(topicId);
  }
  await db.transaction(
    'rw',
    [db.skill_topics, db.sync_changes],
    async () => {
      const existing = await db.skill_topics.get(topicId);
      if (!existing || existing.deleted_at) return;

      const now = new Date().toISOString();
      await db.skill_topics.put({
        ...existing,
        updated_at: now,
        deleted_at: now,
      });
      await enqueueSyncChangeInTx('skill_topics', topicId, 'delete', 1);
    },
  );

  notifySyncQueueMutated();
}

/**
 * Reorders active topics inside a Skill according to `orderedTopicIds` and queues
 * outbox updates for every changed topic.
 */
export async function reorderTopics(
  skillId: string,
  orderedTopicIds: readonly string[],
): Promise<SkillTopicRecord[]> {
  if (isLocalWorkspaceActive()) {
    return localReorderTopics(skillId, orderedTopicIds);
  }
  const reordered = await db.transaction(
    'rw',
    [db.skill_topics, db.sync_changes],
    async () => {
      const all = await db.skill_topics
        .where('skill_id')
        .equals(skillId)
        .filter((t) => !t.deleted_at)
        .toArray();
      const byId = new Map(all.map((t) => [t.id, t]));
      const now = new Date().toISOString();
      const seen = new Set<string>();
      const ordered: SkillTopicRecord[] = [];

      for (const id of orderedTopicIds) {
        const topic = byId.get(id);
        if (topic && !seen.has(id)) {
          seen.add(id);
          ordered.push(topic);
        }
      }
      for (const topic of all) {
        if (!seen.has(topic.id)) {
          ordered.push(topic);
        }
      }

      const result: SkillTopicRecord[] = [];
      for (let idx = 0; idx < ordered.length; idx += 1) {
        const topic = ordered[idx];
        if (!topic) continue;
        if (topic.order_index !== idx) {
          const next: SkillTopicRecord = {
            ...topic,
            order_index: idx,
            updated_at: now,
          };
          await db.skill_topics.put(next);
          await enqueueSyncChangeInTx('skill_topics', next.id, 'update', 1);
          result.push(next);
        } else {
          result.push(topic);
        }
      }

      return result;
    },
  );

  notifySyncQueueMutated();
  return reordered;
}

/**
 * Renames a syllabus section/group across all active topics belonging to a Skill
 * inside one atomic Dexie transaction and queues `'skill_topics'` sync changes.
 */
export async function renameTopicSection(
  skillId: string,
  oldSectionName: string,
  newSectionName: string,
): Promise<SkillTopicRecord[]> {
  if (isLocalWorkspaceActive()) {
    return localRenameTopicSection(skillId, oldSectionName, newSectionName);
  }
  const nextSection = newSectionName.trim();
  if (!nextSection || nextSection === oldSectionName) {
    return listSkillTopics(skillId);
  }

  const updatedTopics = await db.transaction(
    'rw',
    [db.skill_topics, db.sync_changes],
    async () => {
      const siblings = await db.skill_topics
        .where('skill_id')
        .equals(skillId)
        .filter((t) => !t.deleted_at)
        .toArray();
      const now = new Date().toISOString();
      const results: SkillTopicRecord[] = [];

      for (const topic of siblings) {
        if ((topic.section_name.trim() || 'General') === oldSectionName) {
          const next: SkillTopicRecord = {
            ...topic,
            section_name: nextSection,
            updated_at: now,
          };
          await db.skill_topics.put(next);
          await enqueueSyncChangeInTx('skill_topics', next.id, 'update', 1);
          results.push(next);
        } else {
          results.push(topic);
        }
      }

      return results;
    },
  );

  notifySyncQueueMutated();
  return updatedTopics;
}

/**
 * Deletes a syllabus group by either moving its topics to `'General'` or
 * soft-deleting all topics inside that group atomically with outbox tracking.
 */
export async function deleteTopicSection(
  skillId: string,
  sectionName: string,
  mode: 'move_to_general' | 'delete_all',
): Promise<void> {
  if (isLocalWorkspaceActive()) {
    return localDeleteTopicSection(skillId, sectionName, mode);
  }
  await db.transaction(
    'rw',
    [db.skill_topics, db.sync_changes],
    async () => {
      const siblings = await db.skill_topics
        .where('skill_id')
        .equals(skillId)
        .filter((t) => !t.deleted_at)
        .toArray();
      const now = new Date().toISOString();

      for (const topic of siblings) {
        const normalized = topic.section_name.trim() || 'General';
        if (normalized !== sectionName) continue;

        if (mode === 'move_to_general') {
          if (normalized === 'General') continue;
          const moved: SkillTopicRecord = {
            ...topic,
            section_name: 'General',
            updated_at: now,
          };
          await db.skill_topics.put(moved);
          await enqueueSyncChangeInTx('skill_topics', moved.id, 'update', 1);
        } else {
          await db.skill_topics.put({
            ...topic,
            updated_at: now,
            deleted_at: now,
          });
          await enqueueSyncChangeInTx('skill_topics', topic.id, 'delete', 1);
        }
      }
    },
  );

  notifySyncQueueMutated();
}

/**
 * Pushes a Skill record (including soft-delete tombstone) to Supabase `skills`.
 */
export async function pushSkillToSupabase(
  skill: SkillRecord,
  userId: string,
): Promise<void> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Supabase is not configured.');

  const basePayload = {
    id: skill.id,
    user_id: userId,
    name: skill.name,
    description: skill.description ?? null,
    icon: skill.icon,
    color: skill.color,
    target_hours: skill.target_hours ?? null,
    order_index: skill.order_index,
    created_at: skill.created_at,
    updated_at: skill.updated_at,
    deleted_at: skill.deleted_at ?? null,
  };

  const { error } = await client.from('skills').upsert(
    {
      ...basePayload,
      mindmap_data: skill.mindmap_data ?? {},
    },
    { onConflict: 'id' },
  );

  if (error) {
    if (isMissingSkillsTableError(error)) return;
    const missingMindmapCol =
      error.code === '42703' ||
      error.code === 'PGRST204' ||
      /mindmap_data/i.test(error.message);
    if (missingMindmapCol) {
      const retry = await client
        .from('skills')
        .upsert(basePayload, { onConflict: 'id' });
      if (retry.error) {
        if (isMissingSkillsTableError(retry.error)) return;
        throw new Error(retry.error.message);
      }
      return;
    }
    throw new Error(error.message);
  }
}

/**
 * Pushes a SkillTopic record (including soft-delete tombstone) to Supabase `skill_topics`.
 */
export async function pushSkillTopicToSupabase(
  topic: SkillTopicRecord,
  userId: string,
): Promise<void> {
  const client = getSupabaseClient();
  if (!client) throw new Error('Supabase is not configured.');

  const basePayload = {
    id: topic.id,
    user_id: userId,
    skill_id: topic.skill_id,
    section_name: topic.section_name,
    title: topic.title,
    is_completed: topic.is_completed,
    completed_at: topic.completed_at ?? null,
    order_index: topic.order_index,
    created_at: topic.created_at,
    updated_at: topic.updated_at,
    deleted_at: topic.deleted_at ?? null,
  };

  const { error } = await client.from('skill_topics').upsert(
    {
      ...basePayload,
      progress_note: topic.progress_note ?? null,
    },
    { onConflict: 'id' },
  );

  if (error) {
    if (isMissingSkillsTableError(error)) return;
    const missingProgressNoteCol =
      error.code === '42703' ||
      error.code === 'PGRST204' ||
      /progress_note/i.test(error.message);
    if (missingProgressNoteCol) {
      const retry = await client
        .from('skill_topics')
        .upsert(basePayload, { onConflict: 'id' });
      if (retry.error) {
        if (isMissingSkillsTableError(retry.error)) return;
        throw new Error(retry.error.message);
      }
      return;
    }
    throw new Error(error.message);
  }
}

/**
 * Pulls remote `skills` and `skill_topics` from Supabase and applies LWW updates
 * into Dexie without overwriting pending outbox changes.
 */
export async function syncSkillsWithSupabase(userId: string): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;

  const [
    { data: remoteSkillRows, error: skillsErr },
    { data: remoteTopicRows, error: topicsErr },
  ] = await Promise.all([
    fetchAllSupabaseRowsForUser(client, 'skills', userId),
    fetchAllSupabaseRowsForUser(client, 'skill_topics', userId),
  ]);

  if (skillsErr || topicsErr) {
    if (
      (skillsErr && isMissingSkillsTableError(skillsErr)) ||
      (topicsErr && isMissingSkillsTableError(topicsErr))
    ) {
      return false;
    }
    throw new Error(
      skillsErr?.message || topicsErr?.message || 'Failed to sync skills.',
    );
  }

  let applied = false;

  await db.transaction(
    'rw',
    [db.skills, db.skill_topics, db.sync_changes],
    async () => {
      const [localSkills, localTopics, queuedChanges] = await Promise.all([
        db.skills.toArray(),
        db.skill_topics.toArray(),
        db.sync_changes.where('status').notEqual('synced').toArray(),
      ]);

      const pendingSkillIds = new Set(
        queuedChanges
          .filter((c) => c.entityType === 'skills')
          .map((c) => c.entityId),
      );
      const pendingTopicIds = new Set(
        queuedChanges
          .filter((c) => c.entityType === 'skill_topics')
          .map((c) => c.entityId),
      );

      const localSkillMap = new Map(localSkills.map((s) => [s.id, s]));
      const localTopicMap = new Map(localTopics.map((t) => [t.id, t]));

      for (const row of remoteSkillRows ?? []) {
        const id = String(row.id);
        if (pendingSkillIds.has(id)) continue;

        const remoteUpdatedAt = String(row.updated_at);
        const local = localSkillMap.get(id);
        const remoteNewer =
          !local ||
          new Date(remoteUpdatedAt).getTime() > new Date(local.updated_at).getTime();
        if (!remoteNewer) continue;

        const next: SkillRecord = {
          id,
          name: String(row.name),
          ...(typeof row.description === 'string' && row.description
            ? { description: row.description }
            : {}),
          icon: typeof row.icon === 'string' && row.icon ? row.icon : 'book-open',
          color: typeof row.color === 'string' && row.color ? row.color : 'sage',
          ...(typeof row.target_hours === 'number' && Number.isFinite(row.target_hours)
            ? { target_hours: row.target_hours }
            : {}),
          ...(row.mindmap_data &&
          typeof row.mindmap_data === 'object' &&
          !Array.isArray(row.mindmap_data)
            ? { mindmap_data: row.mindmap_data as Record<string, unknown> }
            : {}),
          order_index: Number(row.order_index ?? 0),
          created_at: String(row.created_at),
          updated_at: remoteUpdatedAt,
          deleted_at: typeof row.deleted_at === 'string' ? row.deleted_at : null,
        };
        await db.skills.put(next);
        applied = true;
      }

      for (const row of remoteTopicRows ?? []) {
        const id = String(row.id);
        if (pendingTopicIds.has(id)) continue;

        const remoteUpdatedAt = String(row.updated_at);
        const local = localTopicMap.get(id);
        const remoteNewer =
          !local ||
          new Date(remoteUpdatedAt).getTime() > new Date(local.updated_at).getTime();
        if (!remoteNewer) continue;

        const next: SkillTopicRecord = {
          id,
          skill_id: String(row.skill_id),
          section_name:
            typeof row.section_name === 'string' && row.section_name
              ? row.section_name
              : 'General',
          title: String(row.title),
          progress_note:
            typeof row.progress_note === 'string' && row.progress_note.trim()
              ? row.progress_note.trim()
              : null,
          is_completed: Boolean(row.is_completed),
          completed_at:
            typeof row.completed_at === 'string' ? row.completed_at : null,
          order_index: Number(row.order_index ?? 0),
          created_at: String(row.created_at),
          updated_at: remoteUpdatedAt,
          deleted_at: typeof row.deleted_at === 'string' ? row.deleted_at : null,
        };
        await db.skill_topics.put(next);
        applied = true;
      }
    },
  );

  return applied;
}
