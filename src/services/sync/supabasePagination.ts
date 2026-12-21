export const SUPABASE_PAGE_SIZE = 1000;
export const SUPABASE_MAX_PAGES = 100;

export interface PaginatedFetchResult<T> {
  readonly data: T[];
  readonly error: { message: string; code?: string } | null;
  readonly isComplete: boolean;
  readonly pagesFetched: number;
}

export interface PaginatedFetchOptions {
  readonly pageSize?: number;
  readonly maxPages?: number;
  readonly orderColumn?: string;
}

interface QueryResult<T> {
  data: T[] | null;
  error: { message: string; code?: string } | null;
}

interface PaginatableQuery<T> extends PromiseLike<QueryResult<T>> {
  order?: (
    column: string,
    opts?: { ascending?: boolean },
  ) => PaginatableQuery<T>;
  range?: (from: number, to: number) => PromiseLike<QueryResult<T>>;
}

interface MinimalSupabaseClient {
  // Use `any` to avoid TS2589 deep recursive instantiation with SupabaseClient generics.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  from: (table: string) => any;
}

/**
 * Fetches all rows owned by `userId` from a Supabase table using deterministic
 * keyset-ordered `.range()` pagination so PostgREST's default 1,000-row cap
 * cannot silently truncate pulls and trigger false local deletions (AUD-003).
 */
export async function fetchAllSupabaseRowsForUser<
  T = Record<string, unknown>,
>(
  client: MinimalSupabaseClient,
  table: string,
  userId: string,
  options: PaginatedFetchOptions = {},
): Promise<PaginatedFetchResult<T>> {
  const pageSize = Math.max(1, options.pageSize ?? SUPABASE_PAGE_SIZE);
  const maxPages = Math.max(1, options.maxPages ?? SUPABASE_MAX_PAGES);
  const orderColumn = options.orderColumn ?? 'id';

  const accumulated: T[] = [];
  let pagesFetched = 0;

  while (pagesFetched < maxPages) {
    const baseQuery = client
      .from(table)
      .select('*')
      .eq('user_id', userId) as PaginatableQuery<T>;

    const ordered =
      typeof baseQuery.order === 'function'
        ? baseQuery.order(orderColumn, { ascending: true })
        : baseQuery;
    const hasOrderedRange = typeof ordered?.range === 'function';
    const rangeFn = hasOrderedRange
      ? ordered.range
      : typeof baseQuery.range === 'function'
        ? baseQuery.range
        : undefined;

    if (!rangeFn) {
      pagesFetched += 1;
      const result = await baseQuery;
      if (result.error) {
        return {
          data: [],
          error: result.error,
          isComplete: false,
          pagesFetched,
        };
      }
      const rows = Array.isArray(result.data) ? result.data : [];
      return {
        data: rows,
        error: null,
        isComplete: rows.length < pageSize,
        pagesFetched,
      };
    }

    const from = pagesFetched * pageSize;
    const to = from + pageSize - 1;
    const result = await rangeFn.call(hasOrderedRange ? ordered : baseQuery, from, to);
    pagesFetched += 1;

    if (result.error) {
      return {
        data: [],
        error: result.error,
        isComplete: false,
        pagesFetched,
      };
    }

    const rows = Array.isArray(result.data) ? result.data : [];
    accumulated.push(...rows);

    if (rows.length < pageSize) {
      return {
        data: accumulated,
        error: null,
        isComplete: true,
        pagesFetched,
      };
    }
  }

  return {
    data: accumulated,
    error: null,
    isComplete: false,
    pagesFetched,
  };
}
