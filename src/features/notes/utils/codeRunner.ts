import type { CodeLanguage } from '@/services/storage/db';

export type RunnableCompiledLanguage = 'cpp' | 'c';

export interface CodeExecutionResult {
  readonly ok: boolean;
  readonly stage: 'compile' | 'run' | 'network';
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
  readonly signal?: string | null;
  readonly durationMs: number;
  readonly languageVersion?: string;
  readonly error?: string;
}

export interface RunCompiledCodeOptions {
  readonly language: RunnableCompiledLanguage;
  readonly code: string;
  readonly stdin?: string;
  readonly fileName?: string;
  readonly fetchImpl?: typeof fetch;
}

interface PistonStageOutput {
  readonly stdout?: string;
  readonly stderr?: string;
  readonly output?: string;
  readonly code?: number | null;
  readonly signal?: string | null;
}

interface PistonExecuteResponse {
  readonly language?: string;
  readonly version?: string;
  readonly compile?: PistonStageOutput;
  readonly run?: PistonStageOutput;
  readonly message?: string;
}

export const PISTON_EXECUTE_URL =
  (import.meta.env.VITE_PISTON_API_URL as string | undefined) ||
  'https://emkc.org/api/v2/piston/execute';

const REQUEST_TIMEOUT_MS = 20_000;

export function isCompiledRunnableLanguage(
  language: CodeLanguage,
): language is RunnableCompiledLanguage {
  return language === 'cpp' || language === 'c';
}

/**
 * Compiles and executes C++ or C source code remotely via the Piston API,
 * returning structured compile/runtime stdout, stderr, exit code, and timing.
 */
export async function runCompiledCode(
  options: RunCompiledCodeOptions,
): Promise<CodeExecutionResult> {
  if (!options.code.trim()) {
    return {
      ok: false,
      stage: 'compile',
      stdout: '',
      stderr: '',
      exitCode: null,
      durationMs: 0,
      error: 'No source code to execute.',
    };
  }

  const fetchFn = options.fetchImpl ?? fetch;
  const start = performance.now();
  const controller = new AbortController();
  const timer = globalThis.setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT_MS,
  );

  try {
    const response = await fetchFn(PISTON_EXECUTE_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      signal: controller.signal,
      body: JSON.stringify({
        language: options.language === 'cpp' ? 'c++' : 'c',
        version: '*',
        files: [
          {
            name:
              options.fileName?.trim() ||
              (options.language === 'cpp' ? 'main.cpp' : 'main.c'),
            content: options.code,
          },
        ],
        stdin: options.stdin ?? '',
        compile_timeout: 10000,
        run_timeout: 5000,
      }),
    });

    const durationMs = Math.max(0, Math.round(performance.now() - start));

    if (!response.ok) {
      let message = `Execution service returned HTTP ${response.status}.`;
      try {
        const errBody = (await response.json()) as { message?: string };
        if (errBody?.message) {
          message = errBody.message;
        }
      } catch {
        // Ignore non-JSON error body
      }
      return {
        ok: false,
        stage: 'network',
        stdout: '',
        stderr: '',
        exitCode: null,
        durationMs,
        error: message,
      };
    }

    const data = (await response.json()) as PistonExecuteResponse;
    const compile = data.compile;

    if (
      compile &&
      ((typeof compile.code === 'number' && compile.code !== 0) ||
        Boolean(compile.signal))
    ) {
      const compileStderr =
        compile.stderr || compile.output || 'Compilation failed.';
      return {
        ok: false,
        stage: 'compile',
        stdout: compile.stdout ?? '',
        stderr: compileStderr,
        exitCode: compile.code ?? 1,
        signal: compile.signal ?? null,
        durationMs,
        ...(data.version ? { languageVersion: data.version } : {}),
        error: compileStderr,
      };
    }

    const run = data.run;
    const exitCode = run?.code ?? 0;
    const signal = run?.signal ?? null;
    const stdout = run?.stdout ?? '';
    const stderr = run?.stderr ?? '';
    const ok = exitCode === 0 && !signal;
    const error = !ok
      ? stderr ||
        (signal
          ? `Process terminated by signal ${signal}`
          : `Process exited with code ${exitCode}`)
      : undefined;

    return {
      ok,
      stage: 'run',
      stdout,
      stderr,
      exitCode,
      signal,
      durationMs,
      ...(data.version ? { languageVersion: data.version } : {}),
      ...(error !== undefined ? { error } : {}),
    };
  } catch (err) {
    const durationMs = Math.max(0, Math.round(performance.now() - start));
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      stage: 'network',
      stdout: '',
      stderr: '',
      exitCode: null,
      durationMs,
      error: isAbort
        ? 'Execution timed out after 20 seconds.'
        : err instanceof Error
          ? err.message
          : String(err),
    };
  } finally {
    globalThis.clearTimeout(timer);
  }
}
