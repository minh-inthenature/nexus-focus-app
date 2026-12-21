import { executeSyncCycle } from './syncExecutor';
import {
  recoverStuckSyncingChanges,
  resetFailedChangesToPending,
  subscribeSyncQueueMutation,
} from './syncQueue';
import { SyncStatusPublisher } from './syncStatus';
import type { SyncService, SyncSummary } from './sync.service';
import type { SyncStatusSnapshot, SyncTrigger } from './syncTypes';

export interface SyncRuntimeContext {
  readonly userId: string | null;
  readonly isDriveConnected: boolean;
  readonly notesFolderId: string | null;
}

const EDIT_DEBOUNCE_MS = 1800;
const FOCUS_MIN_INTERVAL_MS = 15_000;
const PERIODIC_SYNC_INTERVAL_MS = 60_000;
const MAX_RETRY_ATTEMPTS = 5;

/**
 * Coordinates automatic and manual hybrid synchronization across IndexedDB,
 * Google Drive, and Supabase with single-flight locking, debounce, crash
 * recovery, and exponential backoff retries.
 */
export class NexusSyncEngine implements SyncService {
  private publisher = new SyncStatusPublisher();
  private contextResolver: () => SyncRuntimeContext = () => ({
    userId: null,
    isDriveConnected: false,
    notesFolderId: null,
  });
  private remoteChangesHandler: (() => Promise<void>) | null = null;

  private started = false;
  private lifecycle = 0;
  private isSyncing = false;
  private inFlightSync: Promise<SyncStatusSnapshot> | null = null;
  private queuedTrailingSync = false;
  private debounceTimer: number | null = null;
  private retryTimer: number | null = null;
  private periodicTimer: number | null = null;
  private consecutiveFailures = 0;
  private lastSyncStartedAtMs = 0;
  private lastHeartbeatMs = Date.now();

  private unsubscribeQueue: (() => void) | null = null;
  private onOnlineBound = () => {
    void this.refreshStatusOnly();
    void this.triggerSync('reconnect');
  };
  private onOfflineBound = () => {
    void this.refreshStatusOnly();
  };
  private onVisibilityChangeBound = () => {
    if (document.visibilityState === 'visible') {
      const elapsed = Date.now() - this.lastSyncStartedAtMs;
      if (
        elapsed >= FOCUS_MIN_INTERVAL_MS ||
        this.publisher.getSnapshot().pendingCount > 0
      ) {
        void this.triggerSync('tab_focus');
      }
    }
  };

  public configure(options: {
    getContext: () => SyncRuntimeContext;
    onRemoteChangesApplied: () => Promise<void>;
  }): void {
    this.contextResolver = options.getContext;
    this.remoteChangesHandler = options.onRemoteChangesApplied;
  }

  public async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    const lifecycle = ++this.lifecycle;

    await recoverStuckSyncingChanges();
    await this.publisher.loadPersistedTimestamp();
    await this.refreshStatusOnly();
    if (lifecycle !== this.lifecycle) return;

    this.unsubscribeQueue = subscribeSyncQueueMutation(() => {
      void this.refreshStatusOnly();
      if (this.contextResolver().userId) this.scheduleDebouncedSync('local_edit');
    });

    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.onOnlineBound);
      window.addEventListener('offline', this.onOfflineBound);
      window.addEventListener('focus', this.onVisibilityChangeBound);
      this.lastHeartbeatMs = Date.now();
      this.periodicTimer = window.setInterval(() => {
        const nowMs = Date.now();
        const elapsedSinceHeartbeat = nowMs - this.lastHeartbeatMs;
        this.lastHeartbeatMs = nowMs;

        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          return;
        }
        if (!this.contextResolver().userId || this.inFlightSync) {
          return;
        }
        // Detect OS sleep/resume where timer interval was suspended > 2x period
        if (elapsedSinceHeartbeat > PERIODIC_SYNC_INTERVAL_MS * 2) {
          void this.triggerSync('reconnect');
          return;
        }
        if (
          typeof document !== 'undefined' &&
          document.visibilityState !== 'visible'
        ) {
          return;
        }
        void this.triggerSync('periodic');
      }, PERIODIC_SYNC_INTERVAL_MS);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibilityChangeBound);
    }
  }

  public stop(): void {
    if (!this.started) return;
    this.started = false;
    this.lifecycle++;
    this.queuedTrailingSync = false;

    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.periodicTimer !== null) {
      window.clearInterval(this.periodicTimer);
      this.periodicTimer = null;
    }
    if (this.unsubscribeQueue) {
      this.unsubscribeQueue();
      this.unsubscribeQueue = null;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.onOnlineBound);
      window.removeEventListener('offline', this.onOfflineBound);
      window.removeEventListener('focus', this.onVisibilityChangeBound);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener(
        'visibilitychange',
        this.onVisibilityChangeBound,
      );
    }
  }

  public async refreshStatusOnly(): Promise<SyncStatusSnapshot> {
    const ctx = this.contextResolver();
    return this.publisher.refreshCounts({
      isConnected: Boolean(ctx.userId),
    });
  }

  public scheduleDebouncedSync(trigger: SyncTrigger = 'local_edit'): void {
    const ctx = this.contextResolver();
    if (!ctx.userId) {
      void this.refreshStatusOnly();
      return;
    }

    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = window.setTimeout(() => {
      this.debounceTimer = null;
      void this.triggerSync(trigger);
    }, EDIT_DEBOUNCE_MS);
  }

  public getIsSyncing(): boolean {
    return this.isSyncing;
  }

  public async triggerSync(
    trigger: SyncTrigger = 'manual',
  ): Promise<SyncStatusSnapshot> {
    if (trigger === 'manual' && this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    if (this.inFlightSync) {
      if (trigger === 'local_edit' || trigger === 'manual') {
        this.queuedTrailingSync = true;
      }
      return this.inFlightSync;
    }

    const ctx = this.contextResolver();
    const isOnline =
      typeof navigator === 'undefined' ? true : navigator.onLine;

    if (!isOnline) {
      this.isSyncing = false;
      return this.publisher.refreshCounts({
        isConnected: Boolean(ctx.userId),
        stateOverride: 'offline',
      });
    }

    if (!ctx.userId) {
      this.isSyncing = false;
      return this.publisher.refreshCounts({
        isConnected: false,
        stateOverride: 'local_only',
      });
    }

    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }

    const { userId } = ctx;

    const runLockedSync = async (): Promise<SyncStatusSnapshot> => {
      this.isSyncing = true;
      this.lastSyncStartedAtMs = Date.now();

      try {
        if (trigger === 'manual') {
          this.consecutiveFailures = 0;
          await resetFailedChangesToPending();
        }
        await this.publisher.refreshCounts({
          isConnected: true,
          stateOverride: 'syncing',
          activeTrigger: trigger,
        });
        const result = await executeSyncCycle(
          userId,
          ctx.isDriveConnected ? ctx.notesFolderId : null,
        );

        if (
          (result.appliedRemoteChanges || trigger === 'manual') &&
          this.remoteChangesHandler
        ) {
          await this.remoteChangesHandler();
        }

        if (result.fatalError) {
          this.consecutiveFailures += 1;
          this.scheduleRetryIfNeeded();
          return await this.publisher.refreshCounts({
            isConnected: true,
            lastError: result.fatalError,
          });
        }

        if (result.errorCount > 0) {
          this.consecutiveFailures += 1;
          this.scheduleRetryIfNeeded();
          return await this.publisher.refreshCounts({
            isConnected: true,
            lastError:
              result.lastError ?? `${result.errorCount} item(s) failed to sync.`,
          });
        }

        this.consecutiveFailures = 0;
        await this.publisher.savePersistedTimestamp(new Date().toISOString());
        return await this.publisher.refreshCounts({ isConnected: true });
      } catch (err) {
        this.consecutiveFailures += 1;
        this.scheduleRetryIfNeeded();
        return await this.publisher.refreshCounts({
          isConnected: true,
          lastError:
            err instanceof Error ? err.message : 'Synchronization failed.',
        });
      } finally {
        this.isSyncing = false;
        await recoverStuckSyncingChanges().catch(() => 0);
        if (this.publisher.getSnapshot().state === 'syncing') {
          await this.publisher
            .refreshCounts({
              isConnected: Boolean(this.contextResolver().userId),
            })
            .catch(() => undefined);
        }
      }
    };

    const runWithWebLock = async (): Promise<SyncStatusSnapshot> => {
      if (
        typeof navigator !== 'undefined' &&
        'locks' in navigator &&
        typeof navigator.locks?.request === 'function'
      ) {
        // AUD-024: Separate Web Lock acquisition errors from runLockedSync errors
        // so failures inside sync never re-run unlocked.
        let lockAcquired = false;
        try {
          return await navigator.locks.request('nexus-sync-lock', () => {
            lockAcquired = true;
            return runLockedSync();
          });
        } catch (err) {
          if (lockAcquired) {
            throw err;
          }
          return runLockedSync();
        }
      }
      return runLockedSync();
    };

    this.inFlightSync = runWithWebLock().finally(() => {
      this.isSyncing = false;
      this.inFlightSync = null;
      if (this.queuedTrailingSync) {
        this.queuedTrailingSync = false;
        void this.triggerSync('local_edit');
      }
    });

    return this.inFlightSync;
  }

  public async retryFailed(): Promise<SyncStatusSnapshot> {
    this.consecutiveFailures = 0;
    await resetFailedChangesToPending();
    return this.triggerSync('retry');
  }

  /**
   * Flushes any pending debounced edit and awaits an active sync cycle up to
   * `timeoutMs` so closing the desktop window leaves IndexedDB and remote state clean.
   */
  public async flushBeforeClose(timeoutMs = 2000): Promise<void> {
    const ctx = this.contextResolver();
    const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;

    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
      if (ctx.userId && isOnline) {
        void this.triggerSync('local_edit');
      }
    }

    const deadline = Date.now() + timeoutMs;
    while (this.inFlightSync || this.queuedTrailingSync) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      const current = this.inFlightSync;
      if (!current) {
        if (this.queuedTrailingSync && ctx.userId && isOnline) {
          this.queuedTrailingSync = false;
          void this.triggerSync('local_edit');
          continue;
        }
        break;
      }
      await Promise.race([
        current.then(() => undefined).catch(() => undefined),
        new Promise<void>((resolve) => {
          window.setTimeout(resolve, remaining);
        }),
      ]);
    }
  }

  private scheduleRetryIfNeeded(): void {
    if (!this.started) return;
    if (this.consecutiveFailures > MAX_RETRY_ATTEMPTS) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;

    const delayMs = Math.min(
      60_000,
      2000 * 2 ** Math.max(0, this.consecutiveFailures - 1),
    );
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
    }
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = null;
      void this.triggerSync('retry');
    }, delayMs);
  }

  // SyncService interface compatibility
  public getSnapshot(): SyncStatusSnapshot {
    return this.publisher.getSnapshot();
  }

  public subscribeSnapshot(
    listener: (snapshot: SyncStatusSnapshot) => void,
  ): () => void {
    return this.publisher.subscribe(listener);
  }

  public getStatus(): SyncSummary {
    const snap = this.publisher.getSnapshot();
    return {
      state:
        snap.state === 'syncing'
          ? 'syncing'
          : snap.state === 'offline'
            ? 'offline'
            : snap.state === 'error'
              ? 'error'
              : 'idle',
      pendingCount: snap.pendingCount + snap.failedCount,
      ...(snap.lastSyncedAt ? { lastSyncedAt: snap.lastSyncedAt } : {}),
      conflicts: [],
    };
  }

  public async syncNow(): Promise<SyncSummary> {
    await this.triggerSync('manual');
    return this.getStatus();
  }

  public subscribe(listener: (summary: SyncSummary) => void): () => void {
    return this.publisher.subscribe(() => {
      listener(this.getStatus());
    });
  }
}

export const syncEngine = new NexusSyncEngine();
