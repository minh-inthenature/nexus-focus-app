import { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Terminal,
  X,
} from 'lucide-react';
import type {
  CodeExecutionResult,
  LocalRunnableLanguage,
} from '@/features/notes/utils/codeRunner';
import { cn } from '@/utils/cn';

export interface CodeOutputPanelProps {
  language: LocalRunnableLanguage;
  stdin: string;
  onChangeStdin: (value: string) => void;
  running: boolean;
  result: CodeExecutionResult | null;
  onClearOutput: () => void;
}

/**
 * Collapsible `Input (stdin)` bar + execution output panel for C, C++, and
 * Python files, rendering `stdout`, compiler/runtime errors, exit code, and timing.
 */
export function CodeOutputPanel({
  language,
  stdin,
  onChangeStdin,
  running,
  result,
  onClearOutput,
}: CodeOutputPanelProps) {
  const [stdinOpen, setStdinOpen] = useState(false);

  const langLabel =
    language === 'cpp' ? 'C++' : language === 'python' ? 'Python' : 'C';
  const stdinLineCount = stdin.trim()
    ? stdin.replace(/\r\n/g, '\n').split('\n').length
    : 0;
  const showOutput = running || result !== null;

  return (
    <section
      aria-label={`${langLabel} runner and output`}
      data-testid="code-output-panel"
      className="mt-3 overflow-hidden rounded-lg border border-border bg-card [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210]"
    >
      {/* Collapsible Input (stdin) drawer */}
      <div className={cn(showOutput && 'border-b border-border [.forest_&]:border-[#1E2623]')}>
        <button
          type="button"
          onClick={() => setStdinOpen((prev) => !prev)}
          aria-expanded={stdinOpen}
          data-testid="toggle-stdin-button"
          className="flex w-full items-center justify-between gap-2 bg-muted/20 px-3 py-2 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground [.forest_&]:bg-[#111614] cursor-pointer"
        >
          <span className="inline-flex items-center gap-1.5">
            {stdinOpen ? (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>Input (stdin)</span>
            {stdinLineCount > 0 ? (
              <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground tabular-nums">
                {stdinLineCount} {stdinLineCount === 1 ? 'line' : 'lines'}
              </span>
            ) : null}
          </span>
          <span className="text-[11px] font-normal text-muted-foreground">
            {stdinOpen ? 'Hide' : 'Optional for cin / scanf'}
          </span>
        </button>

        {stdinOpen ? (
          <div className="border-t border-border/70 p-2.5 [.forest_&]:border-[#1E2623]">
            <textarea
              rows={3}
              value={stdin}
              onChange={(e) => onChangeStdin(e.target.value)}
              data-testid="code-stdin-input"
              aria-label="Standard input (stdin)"
              placeholder="Enter standard input for cin / scanf…"
              className="w-full resize-y rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0B0F0D]"
            />
          </div>
        ) : null}
      </div>

      {/* Output area */}
      {showOutput ? (
        <div>
          <header className="flex items-center justify-between gap-2 border-b border-border bg-muted/30 px-3 py-2 [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#111614]">
            <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-foreground">
              <Terminal className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              <span>Output</span>
              <span className="rounded border border-border bg-background/70 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                {langLabel}
                {result?.languageVersion ? ` ${result.languageVersion}` : ''}
              </span>
              {!running && result ? (
                <>
                  <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground tabular-nums">
                    {result.durationMs} ms
                  </span>
                  {result.exitCode !== null ? (
                    <span
                      className={cn(
                        'rounded px-1.5 py-0.5 font-mono text-[10px] tabular-nums',
                        result.ok
                          ? 'bg-emerald-500/15 text-emerald-500'
                          : 'bg-destructive/15 text-destructive',
                      )}
                    >
                      exit {result.exitCode}
                    </span>
                  ) : null}
                </>
              ) : null}
            </div>

            <button
              type="button"
              onClick={onClearOutput}
              aria-label="Clear output"
              title="Clear output"
              className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </header>

          <div className="space-y-3 p-3">
            {running ? (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <span>Compiling &amp; running {langLabel}…</span>
              </div>
            ) : result && (result.stage === 'compile' || result.stage === 'network') ? (
              <div
                role="alert"
                data-testid="code-output-error"
                className="space-y-1.5 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-xs text-destructive"
              >
                <div className="flex items-center gap-1.5 font-medium">
                  <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    {result.stage === 'compile'
                      ? 'Compilation Error'
                      : 'Execution Error'}
                  </span>
                </div>
                <pre className="min-w-0 whitespace-pre-wrap break-words font-mono text-xs leading-relaxed">
                  {result.stderr || result.error || 'Execution failed.'}
                </pre>
              </div>
            ) : result ? (
              <>
                {result.stdout ? (
                  <pre
                    data-testid="code-output-stdout"
                    className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-background/70 px-3 py-2.5 font-mono text-xs leading-relaxed text-foreground [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0B0F0D]"
                  >
                    {result.stdout}
                  </pre>
                ) : result.ok ? (
                  <div
                    role="status"
                    data-testid="code-output-success"
                    className="flex items-center gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-500"
                  >
                    <CheckCircle2
                      className="h-4 w-4 shrink-0"
                      aria-hidden="true"
                    />
                    <span>Program finished with no output (exit code 0)</span>
                  </div>
                ) : null}

                {result.stderr || !result.ok ? (
                  <div
                    role="alert"
                    data-testid="code-output-error"
                    className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-xs text-destructive"
                  >
                    <AlertCircle
                      className="mt-0.5 h-4 w-4 shrink-0"
                      aria-hidden="true"
                    />
                    <pre className="min-w-0 flex-1 whitespace-pre-wrap break-words font-mono text-xs leading-relaxed">
                      {result.stderr || result.error || 'Runtime error.'}
                    </pre>
                  </div>
                ) : null}
              </>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}
