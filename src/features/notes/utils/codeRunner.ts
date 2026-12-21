import { getPlatform, type LocalDesktopLanguage } from '@/platform';
import type { CodeLanguage } from '@/services/storage/db';
import { useDesktopSettingsStore } from '@/stores/useDesktopSettingsStore';

export type RunnableCompiledLanguage = 'cpp' | 'c';
export type LocalRunnableLanguage = LocalDesktopLanguage;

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

interface WandboxCompileResponse {
  readonly status?: string | number;
  readonly signal?: string;
  readonly compiler_output?: string;
  readonly compiler_error?: string;
  readonly compiler_message?: string;
  readonly program_output?: string;
  readonly program_error?: string;
  readonly program_message?: string;
  readonly message?: string;
}

export const WANDBOX_COMPILE_URL =
  (import.meta.env.VITE_WANDBOX_API_URL as string | undefined) ||
  'https://wandbox.org/api/compile.json';

export const WANDBOX_CONSENT_STORAGE_KEY = 'nexus_wandbox_remote_consent';

export function hasRemoteCodeExecutionConsent(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      window.localStorage?.getItem(WANDBOX_CONSENT_STORAGE_KEY) === 'granted'
    );
  } catch {
    return false;
  }
}

export function setRemoteCodeExecutionConsent(granted: boolean): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (granted) {
      window.localStorage.setItem(WANDBOX_CONSENT_STORAGE_KEY, 'granted');
    } else {
      window.localStorage.removeItem(WANDBOX_CONSENT_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

const REQUEST_TIMEOUT_MS = 20_000;

export function isCompiledRunnableLanguage(
  language: CodeLanguage,
): language is RunnableCompiledLanguage {
  return language === 'cpp' || language === 'c';
}

export function isLocalRunnableLanguage(
  language: CodeLanguage,
): language is LocalRunnableLanguage {
  return language === 'c' || language === 'cpp' || language === 'python';
}

/**
 * Compiles/executes C, C++, or Python locally on Nexus Desktop ONLY when
 * explicitly triggered by the user and enabled in Desktop Settings.
 * Uses structured process arguments (no arbitrary shell strings).
 */
export async function runLocalDesktopCode(options: {
  readonly runId: string;
  readonly language: LocalRunnableLanguage;
  readonly code: string;
  readonly stdin?: string;
}): Promise<CodeExecutionResult> {
  const platform = getPlatform();
  if (!platform.runtime.isDesktop || !platform.desktop) {
    return {
      ok: false,
      stage: 'network',
      stdout: '',
      stderr: '',
      exitCode: null,
      durationMs: 0,
      error: 'Local code execution is only available on Nexus Desktop.',
    };
  }

  const settings = useDesktopSettingsStore.getState();
  if (!settings.localCodeExecutionEnabled) {
    return {
      ok: false,
      stage: 'network',
      stdout: '',
      stderr: '',
      exitCode: null,
      durationMs: 0,
      error: 'Local code execution is disabled in Settings → Desktop.',
    };
  }

  const res = await platform.desktop.runLocalCode({
    runId: options.runId,
    language: options.language,
    code: options.code,
    ...(options.stdin !== undefined ? { stdin: options.stdin } : {}),
    timeoutMs: settings.codeExecutionTimeoutMs,
    overrides: {
      ...(settings.cCompilerPath.trim()
        ? { cCompiler: settings.cCompilerPath.trim() }
        : {}),
      ...(settings.cppCompilerPath.trim()
        ? { cppCompiler: settings.cppCompilerPath.trim() }
        : {}),
      ...(settings.pythonPath.trim()
        ? { pythonPath: settings.pythonPath.trim() }
        : {}),
    },
  });

  return {
    ok: res.ok,
    stage: res.stage,
    stdout: res.stdout,
    stderr: res.stderr,
    exitCode: res.exitCode,
    ...(res.signal !== undefined ? { signal: res.signal } : {}),
    durationMs: res.durationMs,
    ...(res.languageVersion ? { languageVersion: res.languageVersion } : {}),
    ...(res.error ? { error: res.error } : {}),
  };
}

export async function cancelLocalDesktopCode(runId: string): Promise<void> {
  const platform = getPlatform();
  if (!platform.runtime.isDesktop || !platform.desktop) return;
  await platform.desktop.cancelLocalCode(runId);
}

/**
 * Compiles and executes C++ or C source code remotely via the keyless Wandbox API,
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
  const compiler = options.language === 'cpp' ? 'gcc-head' : 'gcc-head-c';
  const start = performance.now();
  const controller = new AbortController();
  const timer = globalThis.setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT_MS,
  );

  try {
    const response = await fetchFn(WANDBOX_COMPILE_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      signal: controller.signal,
      body: JSON.stringify({
        code: options.code,
        compiler,
        stdin: options.stdin ?? '',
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

    const data = (await response.json()) as WandboxCompileResponse;
    const rawStatus = data.status;
    const exitCode =
      rawStatus !== undefined &&
      rawStatus !== '' &&
      Number.isFinite(Number(rawStatus))
        ? Number(rawStatus)
        : null;
    const signal = data.signal || null;
    const compilerError = (
      data.compiler_error ||
      data.compiler_message ||
      ''
    ).trim();
    const stdout = data.program_output ?? '';
    const stderr = data.program_error ?? '';

    if (
      compilerError &&
      (exitCode !== 0 || Boolean(signal)) &&
      !stdout &&
      !stderr
    ) {
      return {
        ok: false,
        stage: 'compile',
        stdout: data.compiler_output ?? '',
        stderr: compilerError,
        exitCode: exitCode ?? 1,
        signal,
        durationMs,
        languageVersion: compiler,
        error: compilerError,
      };
    }

    const ok = exitCode === 0 && !signal;
    const error = !ok
      ? stderr ||
        compilerError ||
        (signal
          ? `Process terminated by signal ${signal}`
          : `Process exited with code ${exitCode ?? 'unknown'}`)
      : undefined;

    return {
      ok,
      stage: 'run',
      stdout,
      stderr,
      exitCode,
      signal,
      durationMs,
      languageVersion: compiler,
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
