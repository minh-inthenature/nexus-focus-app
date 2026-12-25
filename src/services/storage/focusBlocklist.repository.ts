import { getSupabaseClient } from '@/services/auth/supabase.client';
import {
  enqueueSyncChangeInTx,
  notifySyncQueueMutated,
} from '@/services/sync/syncQueue';
import { fetchAllSupabaseRowsForUser } from '@/services/sync/supabasePagination';
import {
  createUuid,
  db,
  type FocusBlocklistItemKind,
  type FocusBlocklistItemRecord,
} from './db';

export type FocusBlocklistPresetId =
  | 'social_media'
  | 'video_entertainment'
  | 'all_distractions';

export interface FocusBlocklistPreset {
  readonly id: FocusBlocklistPresetId;
  readonly label: string;
  readonly description: string;
  readonly items: readonly {
    readonly label: string;
    readonly kind: FocusBlocklistItemKind;
  }[];
}

export const FOCUS_BLOCKLIST_PRESETS: ReadonlyArray<FocusBlocklistPreset> = [
  {
    id: 'social_media',
    label: 'Social Media',
    description: 'Block social feeds and doomscrolling apps.',
    items: [
      { label: 'x.com', kind: 'website' },
      { label: 'instagram.com', kind: 'website' },
      { label: 'tiktok.com', kind: 'website' },
      { label: 'reddit.com', kind: 'website' },
      { label: 'facebook.com', kind: 'website' },
    ],
  },
  {
    id: 'video_entertainment',
    label: 'Video & Entertainment',
    description: 'Block video platforms and streaming services.',
    items: [
      { label: 'youtube.com', kind: 'website' },
      { label: 'netflix.com', kind: 'website' },
      { label: 'twitch.tv', kind: 'website' },
      { label: 'primevideo.com', kind: 'website' },
    ],
  },
  {
    id: 'all_distractions',
    label: 'All Distractions',
    description: 'Full deep-work blocklist: social, video, chat & news.',
    items: [
      { label: 'x.com', kind: 'website' },
      { label: 'instagram.com', kind: 'website' },
      { label: 'tiktok.com', kind: 'website' },
      { label: 'reddit.com', kind: 'website' },
      { label: 'facebook.com', kind: 'website' },
      { label: 'youtube.com', kind: 'website' },
      { label: 'netflix.com', kind: 'website' },
      { label: 'twitch.tv', kind: 'website' },
      { label: 'primevideo.com', kind: 'website' },
      { label: 'discord.com', kind: 'website' },
      { label: 'slack.com', kind: 'website' },
      { label: 'news.ycombinator.com', kind: 'website' },
    ],
  },
];

function isMissingBlocklistTableError(error: {
  code?: string;
  message?: string;
} | null): boolean {
  if (!error) return false;
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    /does not exist|schema cache/i.test(error.message ?? '')
  );
}

function inferBlocklistKind(label: string): FocusBlocklistItemKind {
  return label.includes('.') ? 'website' : 'app';
}

/**
 * Lists all active (non-deleted) Focus Shield blocklist entries sorted by label.
 * Safely returns `[]` when `db.focus_blocklist` is absent in mocked environments.
 */
export async function listFocusBlocklistItems(): Promise<
  FocusBlocklistItemRecord[]
> {
  if (!db.focus_blocklist) return [];
  const all = await db.focus_blocklist.toArray();
  return all
    .filter((item) => !item.deletedAt)
    .sort((a, b) => a.label.localeCompare(b.label));
}

/**
 * Adds a distracting app/website/domain to IndexedDB and queues a Supabase sync
 * mutation. Deduplicates case-insensitively and re-enables soft-deleted or disabled matches.
 */
export async function addFocusBlocklistItem(input: {
  readonly userId?: string;
  readonly label: string;
  readonly kind?: FocusBlocklistItemKind;
}): Promise<FocusBlocklistItemRecord> {
  const cleanLabel = input.label.trim();
  if (!cleanLabel) {
    throw new Error('Blocklist item name or domain is required.');
  }
  const now = new Date().toISOString();
  const kind = input.kind ?? inferBlocklistKind(cleanLabel);

  if (!db.focus_blocklist) {
    return {
      id: createUuid(),
      userId: input.userId || 'local',
      label: cleanLabel,
      kind,
      enabled: true,
      createdAt: now,
      updatedAt: now,
    };
  }

  let saved!: FocusBlocklistItemRecord;
  await db.transaction('rw', [db.focus_blocklist, db.sync_changes], async () => {
    const existingAll = await db.focus_blocklist.toArray();
    const match = existingAll.find(
      (item) => item.label.trim().toLowerCase() === cleanLabel.toLowerCase(),
    );

    if (match) {
      const { deletedAt: _drop, ...rest } = match;
      saved = {
        ...rest,
        label: cleanLabel,
        kind: input.kind ?? match.kind,
        enabled: true,
        updatedAt: now,
      };
      await db.focus_blocklist.put(saved);
      await enqueueSyncChangeInTx('focus_blocklist', saved.id, 'update', 1);
    } else {
      saved = {
        id: createUuid(),
        userId: input.userId || 'local',
        label: cleanLabel,
        kind,
        enabled: true,
        createdAt: now,
        updatedAt: now,
      };
      await db.focus_blocklist.add(saved);
      await enqueueSyncChangeInTx('focus_blocklist', saved.id, 'create', 1);
    }
  });

  notifySyncQueueMutated();
  return saved;
}

/**
 * Toggles a Focus Shield blocklist item's enabled state and queues a sync update.
 */
export async function toggleFocusBlocklistItem(
  itemId: string,
  enabled?: boolean,
): Promise<FocusBlocklistItemRecord | null> {
  if (!db.focus_blocklist) return null;
  const now = new Date().toISOString();
  let updated: FocusBlocklistItemRecord | null = null;

  await db.transaction('rw', [db.focus_blocklist, db.sync_changes], async () => {
    const existing = await db.focus_blocklist.get(itemId);
    if (!existing || existing.deletedAt) return;
    updated = {
      ...existing,
      enabled: typeof enabled === 'boolean' ? enabled : !existing.enabled,
      updatedAt: now,
    };
    await db.focus_blocklist.put(updated);
    await enqueueSyncChangeInTx('focus_blocklist', updated.id, 'update', 1);
  });

  if (updated) {
    notifySyncQueueMutated();
  }
  return updated;
}

/**
 * Soft-deletes a Focus Shield blocklist item and queues a Supabase delete sync change.
 */
export async function deleteFocusBlocklistItem(itemId: string): Promise<void> {
  if (!db.focus_blocklist) return;
  const now = new Date().toISOString();

  await db.transaction('rw', [db.focus_blocklist, db.sync_changes], async () => {
    const existing = await db.focus_blocklist.get(itemId);
    if (!existing) return;
    await db.focus_blocklist.put({
      ...existing,
      enabled: false,
      updatedAt: now,
      deletedAt: now,
    });
    await enqueueSyncChangeInTx('focus_blocklist', itemId, 'delete', 1);
  });

  notifySyncQueueMutated();
}

/**
 * Atomically applies a quick Focus Shield blocklist preset, inserting missing
 * items and re-enabling existing ones in IndexedDB + sync outbox.
 */
export async function applyFocusBlocklistPreset(
  presetId: FocusBlocklistPresetId,
  userId = 'local',
): Promise<FocusBlocklistItemRecord[]> {
  const preset = FOCUS_BLOCKLIST_PRESETS.find((p) => p.id === presetId);
  if (!preset || !db.focus_blocklist) {
    return listFocusBlocklistItems();
  }

  const now = new Date().toISOString();
  await db.transaction('rw', [db.focus_blocklist, db.sync_changes], async () => {
    const existingAll = await db.focus_blocklist.toArray();
    const byLowerLabel = new Map(
      existingAll.map((item) => [item.label.trim().toLowerCase(), item]),
    );

    for (const entry of preset.items) {
      const key = entry.label.trim().toLowerCase();
      const existing = byLowerLabel.get(key);
      if (existing) {
        if (!existing.enabled || existing.deletedAt) {
          const { deletedAt: _drop, ...rest } = existing;
          const next: FocusBlocklistItemRecord = {
            ...rest,
            enabled: true,
            updatedAt: now,
          };
          await db.focus_blocklist.put(next);
          await enqueueSyncChangeInTx('focus_blocklist', next.id, 'update', 1);
        }
      } else {
        const created: FocusBlocklistItemRecord = {
          id: createUuid(),
          userId: userId || 'local',
          label: entry.label,
          kind: entry.kind,
          enabled: true,
          createdAt: now,
          updatedAt: now,
        };
        await db.focus_blocklist.add(created);
        byLowerLabel.set(key, created);
        await enqueueSyncChangeInTx('focus_blocklist', created.id, 'create', 1);
      }
    }
  });

  notifySyncQueueMutated();
  return listFocusBlocklistItems();
}

/**
 * Upserts a single Focus Shield blocklist item to Supabase `focus_blocklist`.
 */
export async function pushFocusBlocklistItemToSupabase(
  item: FocusBlocklistItemRecord,
  userId: string,
): Promise<void> {
  const client = getSupabaseClient();
  if (!client || !userId || userId === 'local') return;

  const { error } = await client.from('focus_blocklist').upsert(
    {
      id: item.id,
      user_id: userId,
      label: item.label,
      kind: item.kind,
      enabled: item.enabled,
      created_at: item.createdAt,
      updated_at: item.updatedAt,
      deleted_at: item.deletedAt ?? null,
    },
    { onConflict: 'id' },
  );

  if (error && !isMissingBlocklistTableError(error)) {
    throw new Error(error.message);
  }
}

/**
 * Deletes/soft-deletes a Focus Shield blocklist item from Supabase `focus_blocklist`.
 */
export async function deleteFocusBlocklistItemFromSupabase(
  itemId: string,
  userId: string,
): Promise<void> {
  const client = getSupabaseClient();
  if (!client || !userId || userId === 'local') return;

  const now = new Date().toISOString();
  const { error } = await client
    .from('focus_blocklist')
    .update({ enabled: false, deleted_at: now, updated_at: now })
    .eq('user_id', userId)
    .eq('id', itemId);

  if (error && !isMissingBlocklistTableError(error)) {
    throw new Error(error.message);
  }
}

/**
 * Pulls remote `focus_blocklist` rows from Supabase and merges newer records
 * into IndexedDB without overwriting locally queued changes.
 */
export async function syncFocusBlocklistWithSupabase(
  userId: string,
): Promise<boolean> {
  if (!db.focus_blocklist) return false;
  const client = getSupabaseClient();
  if (!client || !userId || userId === 'local') return false;

  const { data, error } = await fetchAllSupabaseRowsForUser(
    client,
    'focus_blocklist',
    userId,
  );

  if (error) {
    if (isMissingBlocklistTableError(error)) return false;
    throw new Error(error.message);
  }

  const rows = (data ?? []) as Array<{
    id: string;
    user_id: string;
    label: string;
    kind: string;
    enabled: boolean;
    created_at: string;
    updated_at: string;
    deleted_at: string | null;
  }>;

  let applied = false;
  await db.transaction('rw', [db.focus_blocklist, db.sync_changes], async () => {
    const [locals, pending] = await Promise.all([
      db.focus_blocklist.toArray(),
      db.sync_changes.toArray(),
    ]);
    const localById = new Map(locals.map((item) => [item.id, item]));
    const dirtyIds = new Set(
      pending
        .filter(
          (c) =>
            c.entityType === 'focus_blocklist' &&
            (c.status === 'pending' || c.status === 'syncing'),
        )
        .map((c) => c.entityId),
    );

    const toPut: FocusBlocklistItemRecord[] = [];
    for (const row of rows) {
      if (dirtyIds.has(row.id)) continue;
      const existing = localById.get(row.id);
      if (existing && existing.updatedAt >= row.updated_at) continue;
      const kind: FocusBlocklistItemKind =
        row.kind === 'app' || row.kind === 'category' ? row.kind : 'website';
      toPut.push({
        id: row.id,
        userId: row.user_id,
        label: row.label,
        kind,
        enabled: Boolean(row.enabled),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        ...(row.deleted_at ? { deletedAt: row.deleted_at } : {}),
      });
    }

    if (toPut.length > 0) {
      await db.focus_blocklist.bulkPut(toPut);
      applied = true;
    }
  });

  return applied;
}
