import { AlertCircle, CheckCircle2, Loader2, Table2, X } from 'lucide-react';
import type { SqlExecutionResult } from '@/features/notes/utils/sqlRunner';

export interface SqlOutputPanelProps {
  running: boolean;
  result: SqlExecutionResult | null;
  onClear: () => void;
}

/**
 * Renders in-memory SQLite execution output below the code editor:
 * loading indicator, styled HTML tables for `SELECT` results, success notice
 * for DDL/DML statements, or red error alert on syntax/runtime failures.
 */
export function SqlOutputPanel({
  running,
  result,
  onClear,
}: SqlOutputPanelProps) {
  if (!running && !result) {
    return null;
  }

  return (
    <section
      aria-label="SQL execution output"
      data-testid="sql-output-panel"
      className="mt-3 overflow-hidden rounded-lg border border-border bg-card [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210]"
    >
      <header className="flex items-center justify-between gap-2 border-b border-border bg-muted/30 px-3 py-2 [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#111614]">
        <div className="flex items-center gap-2 text-xs font-medium text-foreground">
          <Table2 className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
          <span>SQL Output</span>
          {!running && result ? (
            <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground tabular-nums">
              {result.durationMs} ms
            </span>
          ) : null}
        </div>

        <button
          type="button"
          onClick={onClear}
          aria-label="Clear SQL output"
          title="Clear SQL output"
          className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </header>

      <div className="p-3">
        {running ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            <span>Executing SQL in sandbox…</span>
          </div>
        ) : result && !result.ok ? (
          <div
            role="alert"
            data-testid="sql-output-error"
            className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-xs text-destructive"
          >
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0"
              aria-hidden="true"
            />
            <pre className="min-w-0 flex-1 whitespace-pre-wrap break-words font-mono text-xs leading-relaxed">
              {result.error || 'SQL execution failed.'}
            </pre>
          </div>
        ) : result && result.tables.length > 0 ? (
          <div className="space-y-4">
            <div className="flex items-center gap-1.5 text-xs text-emerald-500">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{result.message}</span>
            </div>

            {result.tables.map((table, tableIdx) => {
              const displayedRows =
                table.rows.length > 1000 ? table.rows.slice(0, 1000) : table.rows;
              const totalRows = table.totalRows ?? table.rows.length;
              const isTruncated = Boolean(table.truncated) || table.rows.length > 1000;
              return (
              <div key={tableIdx} className="space-y-1.5">
                <div className="text-[11px] font-medium text-muted-foreground">
                  Result {tableIdx + 1} ·{' '}
                  {isTruncated
                    ? `Showing first ${displayedRows.length.toLocaleString()} of ${totalRows.toLocaleString()} rows`
                    : `${table.rows.length} ${table.rows.length === 1 ? 'row' : 'rows'}`}
                </div>

                <div className="overflow-x-auto rounded-md border border-border [.forest_&]:border-[#1E2623]">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-border bg-muted/50 [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#141A17]">
                        {table.columns.map((col, colIdx) => (
                          <th
                            key={`${col}-${colIdx}`}
                            scope="col"
                            className="whitespace-nowrap px-3 py-2 font-mono text-[11px] font-semibold text-foreground"
                          >
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70 [.forest_&]:divide-[#1E2623]">
                      {displayedRows.length === 0 ? (
                        <tr>
                          <td
                            colSpan={Math.max(1, table.columns.length)}
                            className="px-3 py-2.5 text-center italic text-muted-foreground"
                          >
                            Empty result set (0 rows)
                          </td>
                        </tr>
                      ) : (
                        displayedRows.map((row, rowIdx) => (
                          <tr
                            key={rowIdx}
                            className="transition-colors odd:bg-background/30 hover:bg-accent/40"
                          >
                            {row.map((cell, cellIdx) => (
                              <td
                                key={cellIdx}
                                className="whitespace-nowrap px-3 py-1.5 font-mono text-[11px] text-foreground"
                              >
                                {cell === null ? (
                                  <span className="italic text-muted-foreground">
                                    NULL
                                  </span>
                                ) : typeof cell === 'number' ? (
                                  <span className="tabular-nums">{cell}</span>
                                ) : (
                                  cell
                                )}
                              </td>
                            ))}
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
              );
            })}
          </div>
        ) : result ? (
          <div
            role="status"
            data-testid="sql-output-success"
            className="flex items-center gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-500"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{result.message}</span>
          </div>
        ) : null}
      </div>
    </section>
  );
}
