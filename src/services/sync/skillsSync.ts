import { db } from '@/services/storage/db';
import {
  pushSkillToSupabase,
  pushSkillTopicToSupabase,
  syncSkillsWithSupabase,
} from '@/services/storage/skills.repository';
import {
  listActionableChanges,
  markChangeFailed,
  markChangeSynced,
  markChangeSyncing,
} from './syncQueue';
import type { SyncChange } from './syncTypes';

function skillChangePriority(change: SyncChange): number {
  if (change.entityType === 'skills' && change.operation !== 'delete') return 0;
  if (change.entityType === 'skill_topics') return 1;
  return 2;
}

/**
 * Flushes queued `skills` and `skill_topics` mutations to Supabase sequentially,
 * ensuring parent Skills exist remotely before topics and before deletes, then
 * pulls remote updates into Dexie.
 */
export async function runSkillsSyncPhase(userId: string): Promise<{
  appliedRemoteChanges: boolean;
  syncedCount: number;
  errorCount: number;
}> {
  const actionable = await listActionableChanges();
  const skillChanges = actionable
    .filter((c) => c.entityType === 'skills' || c.entityType === 'skill_topics')
    .sort((a, b) => {
      const prioDiff = skillChangePriority(a) - skillChangePriority(b);
      if (prioDiff !== 0) return prioDiff;
      return a.createdAt.localeCompare(b.createdAt);
    });

  let syncedCount = 0;
  let errorCount = 0;

  for (const change of skillChanges) {
    await markChangeSyncing(change.id);
    try {
      if (change.entityType === 'skills') {
        const localSkill = await db.skills.get(change.entityId);
        if (localSkill) {
          await pushSkillToSupabase(localSkill, userId);
        }
      } else {
        const localTopic = await db.skill_topics.get(change.entityId);
        if (localTopic) {
          await pushSkillTopicToSupabase(localTopic, userId);
        }
      }
      await markChangeSynced(change.id);
      syncedCount += 1;
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Skills sync failed.';
      await markChangeFailed(change.id, msg);
      errorCount += 1;
    }
  }

  let appliedRemoteChanges = false;
  try {
    appliedRemoteChanges = await syncSkillsWithSupabase(userId);
  } catch {
    errorCount += 1;
  }

  return {
    appliedRemoteChanges,
    syncedCount,
    errorCount,
  };
}
