import type { SqlJsStatic } from 'sql.js';

export type SqlCellValue = string | number | null;

export interface SqlTableResult {
  readonly columns: readonly string[];
  readonly rows: readonly (readonly SqlCellValue[])[];
}

export interface SqlExecutionResult {
  readonly ok: boolean;
  readonly tables: readonly SqlTableResult[];
  readonly message: string;
  readonly error?: string;
  readonly durationMs: number;
}

let sqlJsPromise: Promise<SqlJsStatic> | null = null;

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
  return value ?? null;
}

/**
 * Executes a SQL script inside a fresh in-memory SQLite (`sql.js`) database
 * instance, returning structured result tables or a clean error summary.
 */
export async function runSqlInSandbox(sql: string): Promise<SqlExecutionResult> {
  const trimmed = sql.trim();
  if (!trimmed) {
    return {
      ok: true,
      tables: [],
      message: 'No SQL statements to execute.',
      durationMs: 0,
    };
  }

  const start = performance.now();
  let db: InstanceType<SqlJsStatic['Database']> | null = null;

  try {
    const SQL = await getSqlJs();
    db = new SQL.Database();
    const rawResults = db.exec(sql);
    const tables: SqlTableResult[] = rawResults.map((res) => ({
      columns: [...res.columns],
      rows: res.values.map((row) => row.map(normalizeCell)),
    }));
    const durationMs = Math.max(0, Math.round(performance.now() - start));

    const message =
      tables.length > 0
        ? `Query executed successfully (${tables.length} result ${tables.length === 1 ? 'set' : 'sets'})`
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
