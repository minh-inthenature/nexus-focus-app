import type { QueryExecResult, SqlJsStatic } from 'sql.js';

export const MAX_SQL_RESULT_ROWS = 1_000;
export const MAX_SQL_CELL_LENGTH = 500;
export const DEFAULT_SQL_TIMEOUT_MS = 5_000;

export type SqlCellValue = string | number | null;

export interface SqlTableResult {
  readonly columns: readonly string[];
  readonly rows: readonly (readonly SqlCellValue[])[];
  readonly totalRows?: number;
  readonly truncated?: boolean;
}

export interface SqlExecutionResult {
  readonly ok: boolean;
  readonly tables: readonly SqlTableResult[];
  readonly message: string;
  readonly error?: string;
  readonly durationMs: number;
}

export interface RunSqlOptions {
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

let sqlJsPromise: Promise<SqlJsStatic> | null = null;
let workerReqSeq = 1;

function getSqlJs(): Promise<SqlJsStatic> {
  if (!sqlJsPromise) {
    sqlJsPromise = import('sql.js')
      .then(async (mod) => {
        const initSqlJs = (mod.default ?? mod) as (config?: {
          locateFile?: (file: string) => string;
        }) => Promise<SqlJsStatic>;

        if (typeof window !== 'undefined') {
          const { default: wasmUrl } = await import(
            'sql.js/dist/sql-wasm-browser.wasm?url'
          );
          return initSqlJs({
            locateFile: () => wasmUrl,
          });
        }

        return initSqlJs();
      })
      .catch((err) => {
        sqlJsPromise = null;
        throw err;
      });
  }
  return sqlJsPromise;
}

function normalizeCell(
  value: number | string | Uint8Array | null,
): SqlCellValue {
  if (value instanceof Uint8Array) {
    return `BLOB (${value.byteLength} bytes)`;
  }
  if (typeof value === 'string' && value.length > MAX_SQL_CELL_LENGTH) {
    return `${value.slice(0, MAX_SQL_CELL_LENGTH)}…`;
  }
  return value ?? null;
}

function normalizeResults(rawResults: QueryExecResult[]): SqlTableResult[] {
  return rawResults.map((res) => {
    const totalRows = res.values.length;
    const truncated = totalRows > MAX_SQL_RESULT_ROWS;
    const sliced = truncated
      ? res.values.slice(0, MAX_SQL_RESULT_ROWS)
      : res.values;
    return {
      columns: [...res.columns],
      rows: sliced.map((row) => row.map(normalizeCell)),
      ...(truncated ? { totalRows, truncated: true } : {}),
    };
  });
}

function runSqlInWorker(
  sql: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<SqlExecutionResult> {
  const start = performance.now();
  return new Promise((resolve) => {
    const worker = new Worker(new URL('./sqlWorker.ts', import.meta.url), {
      type: 'module',
    });
    const reqId = workerReqSeq++;
    let settled = false;

    const cleanup = () => {
      window.clearTimeout(timer);
      signal?.removeEventListener('abort', handleAbort);
      worker.terminate();
    };

    const finish = (result: SqlExecutionResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const handleAbort = () => {
      finish({
        ok: false,
        tables: [],
        message: '',
        error: 'SQL execution cancelled.',
        durationMs: Math.max(0, Math.round(performance.now() - start)),
      });
    };

    const timer = window.setTimeout(() => {
      finish({
        ok: false,
        tables: [],
        message: '',
        error: `SQL execution timed out after ${timeoutMs} ms (possible infinite query).`,
        durationMs: Math.max(0, Math.round(performance.now() - start)),
      });
    }, timeoutMs);

    if (signal?.aborted) {
      handleAbort();
      return;
    }
    signal?.addEventListener('abort', handleAbort, { once: true });

    worker.onmessage = (event: MessageEvent<{ id: number; result: SqlExecutionResult }>) => {
      if (event.data?.id !== reqId) return;
      finish(event.data.result);
    };

    worker.onerror = (event) => {
      finish({
        ok: false,
        tables: [],
        message: '',
        error: event.message || 'SQL worker failed unexpectedly.',
        durationMs: Math.max(0, Math.round(performance.now() - start)),
      });
    };

    worker.postMessage({
      id: reqId,
      sql,
      maxRows: MAX_SQL_RESULT_ROWS,
      maxCellLength: MAX_SQL_CELL_LENGTH,
    });
  });
}

/**
 * Executes a SQL script inside a fresh in-memory SQLite (`sql.js`) database.
 * Uses a dedicated Web Worker with a hard timeout in browser/WebView runtimes
 * so runaway queries never freeze the main UI thread.
 */
export async function runSqlInSandbox(
  sql: string,
  options?: RunSqlOptions,
): Promise<SqlExecutionResult> {
  const trimmed = sql.trim();
  if (!trimmed) {
    return {
      ok: true,
      tables: [],
      message: 'No SQL statements to execute.',
      durationMs: 0,
    };
  }

  const timeoutMs = options?.timeoutMs ?? DEFAULT_SQL_TIMEOUT_MS;
  if (typeof Worker !== 'undefined' && typeof window !== 'undefined') {
    return runSqlInWorker(sql, timeoutMs, options?.signal);
  }

  const start = performance.now();
  let db: InstanceType<SqlJsStatic['Database']> | null = null;

  try {
    const SQL = await getSqlJs();
    db = new SQL.Database();
    const tables = normalizeResults(db.exec(sql));
    const durationMs = Math.max(0, Math.round(performance.now() - start));
    const truncatedCount = tables.filter((t) => t.truncated).length;

    const message =
      tables.length > 0
        ? `Query executed successfully (${tables.length} result ${tables.length === 1 ? 'set' : 'sets'}${truncatedCount > 0 ? `, capped at ${MAX_SQL_RESULT_ROWS} rows` : ''})`
        : 'Query executed successfully';

    return {
      ok: true,
      tables,
      message,
      durationMs,
    };
  } catch (err) {
    const durationMs = Math.max(0, Math.round(performance.now() - start));
    return {
      ok: false,
      tables: [],
      message: '',
      error: err instanceof Error ? err.message : String(err),
      durationMs,
    };
  } finally {
    db?.close();
  }
}
