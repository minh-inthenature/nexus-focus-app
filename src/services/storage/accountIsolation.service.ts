import { db } from './db';

const ACTIVE_USER_META_KEY = 'active_user_id';
const SENSITIVE_LOCAL_STORAGE_KEYS = [
  'nexus_gemini_api_key',
  'nexus-local-asset-registry-v1',
];
const NOTE_DRAFT_PREFIX = 'nexus:note-draft:';

/**
 * Clears user-sensitive secrets and unsaved note drafts from browser storage
 * on account switch or explicit sign-out (AUD-006).
 */
export function clearSensitiveClientStorage(): void {
  if (typeof window === 'undefined') return;

  try {
    if (window.localStorage) {
      for (const key of SENSITIVE_LOCAL_STORAGE_KEYS) {
        window.localStorage.removeItem(key);
      }
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const key = window.localStorage.key(i);
        if (key && key.startsWith(NOTE_DRAFT_PREFIX)) {
          keysToRemove.push(key);
        }
      }
      for (const key of keysToRemove) {
        window.localStorage.removeItem(key);
      }
    }
  } catch {
    // Ignore storage access errors in restricted WebViews
  }

  try {
    if (window.sessionStorage) {
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.sessionStorage.length; i += 1) {
        const key = window.sessionStorage.key(i);
        if (key && key.startsWith(NOTE_DRAFT_PREFIX)) {
          keysToRemove.push(key);
        }
      }
      for (const key of keysToRemove) {
        window.sessionStorage.removeItem(key);
      }
    }
  } catch {
    // Ignore storage access errors in restricted WebViews
  }
}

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
    // AUD-006: Flush/settle any in-flight sync pass before wiping Dexie so
    // User A's records cannot race into User B's account.
    try {
      const { syncEngine } = await import('@/services/sync/syncEngine');
      await syncEngine.flushBeforeClose(2000);
    } catch {
      // Proceed with isolation wipe even if sync flush fails
    }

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

    clearSensitiveClientStorage();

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
