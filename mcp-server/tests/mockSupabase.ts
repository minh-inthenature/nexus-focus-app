import type { SupabaseClient } from '@supabase/supabase-js';

export interface MockTableStore {
  notes: Record<string, unknown>[];
  sync_folders: Record<string, unknown>[];
  tasks: Record<string, unknown>[];
  calendar_events: Record<string, unknown>[];
  habits: Record<string, unknown>[];
  habit_logs: Record<string, unknown>[];
  skills: Record<string, unknown>[];
  skill_topics: Record<string, unknown>[];
  focus_sessions: Record<string, unknown>[];
  mcp_audit_logs: Record<string, unknown>[];
}

export function createEmptyStore(): MockTableStore {
  return {
    notes: [],
    sync_folders: [],
    tasks: [],
    calendar_events: [],
    habits: [],
    habit_logs: [],
    skills: [],
    skill_topics: [],
    focus_sessions: [],
    mcp_audit_logs: [],
  };
}

type FilterFn = (row: Record<string, unknown>) => boolean;

class MockQueryBuilder {
  private readonly store: MockTableStore;
  private readonly table: keyof MockTableStore;
  private readonly activeUserId: string;
  private filters: FilterFn[] = [];
  private orderBy: { col: string; ascending: boolean } | null = null;
  private limitCount: number | null = null;
  private mode: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
  private payload: Record<string, unknown> | Record<string, unknown>[] | null = null;

  constructor(
    store: MockTableStore,
    table: keyof MockTableStore,
    activeUserId: string,
  ) {
    this.store = store;
    this.table = table;
    this.activeUserId = activeUserId;
    // Enforce RLS: caller can only read/mutate rows belonging to activeUserId
    this.filters.push((row) => row.user_id === this.activeUserId);
  }

  select(_cols?: string) {
    return this;
  }

  insert(values: Record<string, unknown> | Record<string, unknown>[]) {
    this.mode = 'insert';
    this.payload = values;
    return this;
  }

  update(values: Record<string, unknown>) {
    this.mode = 'update';
    this.payload = values;
    return this;
  }

  upsert(
    values: Record<string, unknown> | Record<string, unknown>[],
    _opts?: { onConflict?: string },
  ) {
    this.mode = 'upsert';
    this.payload = values;
    return this;
  }

  delete() {
    this.mode = 'delete';
    return this;
  }

  eq(col: string, val: unknown) {
    this.filters.push((row) => row[col] === val);
    return this;
  }

  neq(col: string, val: unknown) {
    this.filters.push((row) => row[col] !== val);
    return this;
  }

  is(col: string, val: null) {
    this.filters.push((row) => (row[col] ?? null) === val);
    return this;
  }

  gte(col: string, val: string) {
    this.filters.push((row) => String(row[col] ?? '') >= val);
    return this;
  }

  lte(col: string, val: string) {
    this.filters.push((row) => String(row[col] ?? '') <= val);
    return this;
  }

  order(col: string, opts?: { ascending?: boolean }) {
    this.orderBy = { col, ascending: opts?.ascending ?? true };
    return this;
  }

  limit(n: number) {
    this.limitCount = n;
    return this;
  }

  private execute(): {
    data: Record<string, unknown>[] | null;
    error: { message: string; code?: string } | null;
  } {
    const rows = this.store[this.table];

    if (this.mode === 'insert') {
      const items = Array.isArray(this.payload)
        ? this.payload
        : [this.payload ?? {}];
      const inserted: Record<string, unknown>[] = [];
      for (const item of items) {
        if (item.user_id !== this.activeUserId) {
          return {
            data: null,
            error: { message: 'new row violates row-level security policy', code: '42501' },
          };
        }
        const clone = { ...item };
        rows.push(clone);
        inserted.push(clone);
      }
      return { data: inserted, error: null };
    }

    if (this.mode === 'upsert') {
      const items = Array.isArray(this.payload)
        ? this.payload
        : [this.payload ?? {}];
      const upserted: Record<string, unknown>[] = [];
      for (const item of items) {
        if (item.user_id !== this.activeUserId) {
          return {
            data: null,
            error: { message: 'new row violates row-level security policy', code: '42501' },
          };
        }
        const idx = rows.findIndex(
          (r) => r.id === item.id && r.user_id === this.activeUserId,
        );
        const clone = { ...item };
        if (idx >= 0) {
          rows[idx] = { ...rows[idx], ...clone };
          upserted.push(rows[idx]!);
        } else {
          rows.push(clone);
          upserted.push(clone);
        }
      }
      return { data: upserted, error: null };
    }

    const matches = (r: Record<string, unknown>) =>
      this.filters.every((fn) => fn(r));

    if (this.mode === 'update') {
      const patch = (this.payload ?? {}) as Record<string, unknown>;
      const updated: Record<string, unknown>[] = [];
      for (let i = 0; i < rows.length; i += 1) {
        const current = rows[i]!;
        if (matches(current)) {
          const next = { ...current, ...patch };
          rows[i] = next;
          updated.push(next);
        }
      }
      return { data: updated, error: null };
    }

    if (this.mode === 'delete') {
      const deleted: Record<string, unknown>[] = [];
      for (let i = rows.length - 1; i >= 0; i -= 1) {
        const current = rows[i]!;
        if (matches(current)) {
          deleted.push(current);
          rows.splice(i, 1);
        }
      }
      return { data: deleted, error: null };
    }

    let result = rows.filter(matches).map((r) => ({ ...r }));
    if (this.orderBy) {
      const { col, ascending } = this.orderBy;
      result.sort((a, b) => {
        const av = a[col];
        const bv = b[col];
        if (typeof av === 'number' && typeof bv === 'number') {
          return ascending ? av - bv : bv - av;
        }
        const cmp = String(av ?? '').localeCompare(String(bv ?? ''));
        return ascending ? cmp : -cmp;
      });
    }
    if (this.limitCount !== null) {
      result = result.slice(0, this.limitCount);
    }
    return { data: result, error: null };
  }

  async single() {
    const res = this.execute();
    if (res.error) return { data: null, error: res.error };
    const first = res.data?.[0];
    if (!first) {
      return { data: null, error: { message: 'Row not found', code: 'PGRST116' } };
    }
    return { data: first, error: null };
  }

  async maybeSingle() {
    const res = this.execute();
    if (res.error) return { data: null, error: res.error };
    return { data: res.data?.[0] ?? null, error: null };
  }

  then<TResult1 = { data: Record<string, unknown>[] | null; error: { message: string } | null }, TResult2 = never>(
    onfulfilled?:
      | ((value: { data: Record<string, unknown>[] | null; error: { message: string } | null }) => TResult1 | PromiseLike<TResult1>)
      | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve(this.execute()).then(onfulfilled, onrejected);
  }
}

export function createMockSupabaseForTokens(
  store: MockTableStore,
  tokenToUser: Record<string, { id: string; email: string }>,
) {
  return (_url: string, _anonKey: string, bearerToken: string): SupabaseClient => {
    const user = tokenToUser[bearerToken] ?? null;
    const activeUserId = user?.id ?? '__invalid__';

    const client = {
      auth: {
        getUser: async (token?: string) => {
          const resolved = token ? tokenToUser[token] : user;
          if (!resolved) {
            return {
              data: { user: null },
              error: { message: 'Invalid JWT' },
            };
          }
          return {
            data: { user: { id: resolved.id, email: resolved.email } },
            error: null,
          };
        },
      },
      from: (table: keyof MockTableStore) =>
        new MockQueryBuilder(store, table, activeUserId),
    };

    return client as unknown as SupabaseClient;
  };
}
