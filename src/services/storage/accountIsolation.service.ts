import { db } from './db';

const ACTIVE_USER_META_KEY = 'active_user_id';

export interface AccountIsolationResult {
  readonly switchedAccount: boolean;
  readonly previousUserId: string | null;
  readonly activeUserId: string;
}

/**
 * Atomically clears all 19 IndexedDB tables inside `nexus_db` while preserving
 * the database schema and version.
 */
export async function clearAllLocalWorkspaceTables(): Promise<void> {
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables) {
      await table.clear();
    }
  });
}

/**
 * Enforces strict multi-account isolation inside shared IndexedDB (`nexus_db`):
 * - Fresh install or Local Mode -> User X: preserves local workspace data and binds `active_user_id = X`.
 * - User X re-authenticating after expiry/logout: preserves local data.
 * - User A -> User B switch: atomically wipes all 19 tables so User A's notes,
 *   outbox changes, tasks, habits, or mappings never leak or sync into User B.
 */
export async function ensureAccountIsolation(
  userId: string,
): Promise<AccountIsolationResult> {
  const existing = await db.sync_meta.get(ACTIVE_USER_META_KEY);
  const previousUserId =
    typeof existing?.value === 'string' && existing.value.length > 0
      ? existing.value
      : null;

  if (previousUserId && previousUserId !== userId) {
    await db.transaction('rw', db.tables, async () => {
      for (const table of db.tables) {
        await table.clear();
      }
      await db.sync_meta.put({
        key: ACTIVE_USER_META_KEY,
        value: userId,
        updatedAt: new Date().toISOString(),
      });
    });

    return {
      switchedAccount: true,
      previousUserId,
      activeUserId: userId,
    };
  }

  if (previousUserId !== userId) {
    await db.sync_meta.put({
      key: ACTIVE_USER_META_KEY,
      value: userId,
      updatedAt: new Date().toISOString(),
    });
  }

  return {
    switchedAccount: false,
    previousUserId,
    activeUserId: userId,
  };
}
