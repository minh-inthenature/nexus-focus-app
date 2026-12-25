import { db } from '@/services/storage/db';
import { reconcileActiveFocusSession } from '@/services/storage/activeFocusSession.repository';
import {
  deleteFocusBlocklistItemFromSupabase,
  pushFocusBlocklistItemToSupabase,
  syncFocusBlocklistWithSupabase,
} from '@/services/storage/focusBlocklist.repository';
import {
  deleteFocusSessionFromSupabase,
  pushFocusSessionToSupabase,
  syncFocusSessionsWithSupabase,
} from '@/services/storage/focusSessions.repository';
import {
  listActionableChanges,
  markChangeFailed,
  markChangeSynced,
  markChangeSyncing,
} from './syncQueue';

/**
 * Flushes queued `focus_session` mutations to Supabase sequentially, then
 * pulls remote sessions so Focus totals stay consistent across devices.
 */
export async function runFocusSessionsSyncPhase(userId: string): Promise<{
  appliedRemoteChanges: boolean;
  syncedCount: number;
  errorCount: number;
}> {
  const actionable = await listActionableChanges();
  const focusChanges = actionable
    .filter((c) => c.entityType === 'focus_session')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  let syncedCount = 0;
  let errorCount = 0;

  for (const change of focusChanges) {
    await markChangeSyncing(change.id);
    try {
      if (change.operation === 'delete') {
        await deleteFocusSessionFromSupabase(change.entityId, userId);
      } else {
        const local = await db.focus_sessions.get(change.entityId);
        if (local) {
          await pushFocusSessionToSupabase(local, userId);
        }
      }
      await markChangeSynced(change.id);
      syncedCount += 1;
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Focus session sync failed.';
      await markChangeFailed(change.id, msg);
      errorCount += 1;
    }
  }

  let appliedRemoteChanges = false;
  try {
    appliedRemoteChanges = await syncFocusSessionsWithSupabase(userId);
  } catch {
    errorCount += 1;
  }

  // Sync Focus Shield blocklist entries when the IndexedDB table is present.
  if (db.focus_blocklist) {
    const blocklistChanges = actionable
      .filter((c) => c.entityType === 'focus_blocklist')
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    for (const change of blocklistChanges) {
      await markChangeSyncing(change.id);
      try {
        if (change.operation === 'delete') {
          await deleteFocusBlocklistItemFromSupabase(change.entityId, userId);
        } else {
          const local = await db.focus_blocklist.get(change.entityId);
          if (local) {
            await pushFocusBlocklistItemToSupabase(local, userId);
          }
        }
        await markChangeSynced(change.id);
        syncedCount += 1;
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Focus blocklist sync failed.';
        await markChangeFailed(change.id, msg);
        errorCount += 1;
      }
    }

    try {
      const appliedBlocklist = await syncFocusBlocklistWithSupabase(userId);
      if (appliedBlocklist) {
        appliedRemoteChanges = true;
      }
    } catch {
      errorCount += 1;
    }
  }

  try {
    await reconcileActiveFocusSession(userId);
  } catch {
    // Non-fatal if active_focus_sessions table is missing or device is offline.
  }

  return {
    appliedRemoteChanges,
    syncedCount,
    errorCount,
  };
}
