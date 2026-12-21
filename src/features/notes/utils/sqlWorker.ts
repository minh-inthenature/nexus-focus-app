import type { SqlJsStatic } from 'sql.js';

interface SqlWorkerRequest {
  id: number;
  sql: string;
  maxRows: number;
  maxCellLength: number;
}

type SqlCellValue = string | number | null;

interface SqlTableResult {
  columns: string[];
  rows: SqlCellValue[][];
  totalRows?: number;
  truncated?: boolean;
}

interface SqlExecutionResult {
  ok: boolean;
  tables: SqlTableResult[];
  message: string;
  error?: string;
  durationMs: number;
}

let sqlJsPromise: Promise<SqlJsStatic> | null = null;

function getSqlJs(): Promise<SqlJsStatic> {
  if (!sqlJsPromise) {
    sqlJsPromise = import('sql.js')
      .then(async (mod) => {
        const initSqlJs = (mod.default ?? mod) as (config?: {
          locateFile?: (file: string) => string;
        }) => Promise<SqlJsStatic>;
        const { default: wasmUrl } = await import(
          'sql.js/dist/sql-wasm-browser.wasm?url'
        );
        return initSqlJs({
          locateFile: () => wasmUrl,
        });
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
  maxCellLength: number,
): SqlCellValue {
  if (value instanceof Uint8Array) {
    return `BLOB (${value.byteLength} bytes)`;
  }
  if (typeof value === 'string' && value.length > maxCellLength) {
    return `${value.slice(0, maxCellLength)}…`;
  }
  return value ?? null;
}

self.onmessage = async (event: MessageEvent<SqlWorkerRequest>) => {
  const { id, sql, maxRows, maxCellLength } = event.data;
  const start = performance.now();
  let db: InstanceType<SqlJsStatic['Database']> | null = null;

  try {
    const SQL = await getSqlJs();
    db = new SQL.Database();
    const rawResults = db.exec(sql);
    const tables: SqlTableResult[] = rawResults.map((res) => {
      const totalRows = res.values.length;
      const truncated = totalRows > maxRows;
      const sliced = truncated ? res.values.slice(0, maxRows) : res.values;
      return {
        columns: [...res.columns],
        rows: sliced.map((row) =>
          row.map((cell) => normalizeCell(cell, maxCellLength)),
        ),
        ...(truncated ? { totalRows, truncated: true } : {}),
      };
    });
    const durationMs = Math.max(0, Math.round(performance.now() - start));
    const truncatedCount = tables.filter((t) => t.truncated).length;
    const message =
      tables.length > 0
        ? `Query executed successfully (${tables.length} result ${tables.length === 1 ? 'set' : 'sets'}${truncatedCount > 0 ? `, capped at ${maxRows} rows` : ''})`
        : 'Query executed successfully';

    const result: SqlExecutionResult = {
      ok: true,
      tables,
      message,
      durationMs,
    };
    self.postMessage({ id, result });
  } catch (err) {
    const durationMs = Math.max(0, Math.round(performance.now() - start));
    const result: SqlExecutionResult = {
      ok: false,
      tables: [],
      message: '',
      error: err instanceof Error ? err.message : String(err),
      durationMs,
    };
    self.postMessage({ id, result });
  } finally {
    db?.close();
  }
};
