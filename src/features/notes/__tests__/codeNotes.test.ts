import { describe, expect, it, vi } from 'vitest';
import { analyzeCodeDiagnostics } from '@/features/notes/utils/codeDiagnostics';
import {
  countLinesAndChars,
  detectCodeLanguageFromTitle,
  extractCodeTags,
  getCodeLanguageMeta,
  swapCodeTitleExtension,
} from '@/features/notes/utils/codeNote';
import { runSqlInSandbox } from '@/features/notes/utils/sqlRunner';
import {
  isCompiledRunnableLanguage,
  runCompiledCode,
  WANDBOX_COMPILE_URL,
} from '@/features/notes/utils/codeRunner';

describe('codeNote utilities', () => {
  it('detects supported code languages from note titles and extensions', () => {
    expect(detectCodeLanguageFromTitle('binary_search.cpp')).toBe('cpp');
    expect(detectCodeLanguageFromTitle('graph.hpp')).toBe('cpp');
    expect(detectCodeLanguageFromTitle('main.py')).toBe('python');
    expect(detectCodeLanguageFromTitle('kernel.c')).toBe('c');
    expect(detectCodeLanguageFromTitle('solver.ts')).toBe('typescript');
    expect(detectCodeLanguageFromTitle('helper.jsx')).toBe('javascript');
    expect(detectCodeLanguageFromTitle('schema.sql')).toBe('sql');
    expect(detectCodeLanguageFromTitle('architecture.md')).toBeNull();
    expect(detectCodeLanguageFromTitle('Plain Note Title')).toBeNull();
  });

  it('swaps filename extensions cleanly when switching code languages', () => {
    expect(swapCodeTitleExtension('binary_search.cpp', 'python')).toBe(
      'binary_search.py',
    );
    expect(swapCodeTitleExtension('Notes Without Ext', 'typescript')).toBe(
      'Notes Without Ext',
    );
    expect(swapCodeTitleExtension('query.py', 'sql')).toBe('query.sql');
    expect(getCodeLanguageMeta('sql')).toMatchObject({
      id: 'sql',
      ext: '.sql',
      monacoId: 'sql',
      defaultTitle: 'untitled.sql',
    });
  });

  it('computes line and character counts accurately', () => {
    expect(countLinesAndChars('')).toEqual({ lines: 0, chars: 0 });
    expect(countLinesAndChars('int x = 1;\nreturn x;')).toEqual({
      lines: 2,
      chars: 20,
    });
  });

  it('filters C/C++ preprocessor keywords out of code #tags while preserving real tags', () => {
    const cpp = `#include <iostream>\n#define MAX_N 100\n// #algorithms #dp-practice\nint main() { return 0; }`;
    expect(extractCodeTags(cpp)).toEqual(['algorithms', 'dp-practice']);
  });
});

describe('analyzeCodeDiagnostics', () => {
  it('returns no errors for valid C++ code', () => {
    const validCpp = `#include <iostream>
int main() {
  std::cout << "{ignore braces in string}" << std::endl;
  return 0;
}
`;
    expect(analyzeCodeDiagnostics(validCpp, 'cpp')).toEqual([]);
  });

  it('detects unmatched braces and mismatched brackets in C++', () => {
    const invalidCpp = `int main() {
  int a[3] = {1, 2, 3);
  return 0;
`;
    const diags = analyzeCodeDiagnostics(invalidCpp, 'cpp');
    expect(diags.length).toBeGreaterThanOrEqual(2);
    expect(diags.some((d) => d.message.includes('Mismatched delimiter'))).toBe(
      true,
    );
    expect(diags.some((d) => d.message.includes("Unclosed '{'"))).toBe(true);
  });

  it('detects unclosed string literals and missing #endif', () => {
    const brokenC = `#ifdef DEBUG
int main(void) {
  const char *s = "unclosed
  return 0;
}
`;
    const diags = analyzeCodeDiagnostics(brokenC, 'c');
    expect(
      diags.some((d) => d.message.includes('Unclosed string literal')),
    ).toBe(true);
    expect(diags.some((d) => d.message.includes('missing #endif'))).toBe(true);
  });

  it('detects missing colons on Python compound statements', () => {
    const brokenPy = `def solve(nums)
    if len(nums) > 0:
        return nums[0]
    return 0
`;
    const diags = analyzeCodeDiagnostics(brokenPy, 'python');
    expect(diags).toHaveLength(1);
    expect(diags[0]?.line).toBe(1);
    expect(diags[0]?.message).toContain("Expected ':'");
  });

  it('returns empty diagnostics for TS/JS so Monaco built-in worker owns validation', () => {
    expect(analyzeCodeDiagnostics('const x: number = "bad"; {', 'typescript')).toEqual(
      [],
    );
    expect(analyzeCodeDiagnostics('const x = (;', 'javascript')).toEqual([]);
    expect(
      analyzeCodeDiagnostics(
        "SELECT * FROM users WHERE name = 'unclosed; -- comment",
        'sql',
      ),
    ).toEqual([]);
  });
});

describe('runSqlInSandbox', () => {
  it('executes the SQL starter template and returns a result table', async () => {
    const starter = getCodeLanguageMeta('sql').starterCode;
    const res = await runSqlInSandbox(starter);

    expect(res.ok).toBe(true);
    expect(res.error).toBeUndefined();
    expect(res.tables).toHaveLength(1);
    expect(res.tables[0]?.columns).toEqual(['id', 'name', 'major', 'gpa']);
    expect(res.tables[0]?.rows).toEqual([
      [1, 'Alice', 'Computer Science', 3.9],
      [3, 'Charlie', 'Physics', 3.85],
      [2, 'Bob', 'Mathematics', 3.7],
    ]);
  });

  it('supports multiple SELECT statements returning multiple tables in order', async () => {
    const res = await runSqlInSandbox(`
      CREATE TABLE items (id INTEGER PRIMARY KEY, label TEXT);
      INSERT INTO items (label) VALUES ('alpha'), ('beta');
      SELECT id, label FROM items ORDER BY id ASC;
      SELECT COUNT(*) AS total FROM items;
    `);

    expect(res.ok).toBe(true);
    expect(res.tables).toHaveLength(2);
    expect(res.tables[0]).toEqual({
      columns: ['id', 'label'],
      rows: [
        [1, 'alpha'],
        [2, 'beta'],
      ],
    });
    expect(res.tables[1]).toEqual({
      columns: ['total'],
      rows: [[2]],
    });
  });

  it('returns a success message for non-returning DDL/DML statements', async () => {
    const res = await runSqlInSandbox(`
      CREATE TABLE logs (id INTEGER PRIMARY KEY, note TEXT);
      INSERT INTO logs (note) VALUES ('first');
      UPDATE logs SET note = 'updated' WHERE id = 1;
      DELETE FROM logs WHERE id = 1;
    `);

    expect(res.ok).toBe(true);
    expect(res.tables).toEqual([]);
    expect(res.message).toBe('Query executed successfully');
  });

  it('returns a clear error message on SQL syntax or runtime errors', async () => {
    const res = await runSqlInSandbox('SELEC * FROM missing_table;');

    expect(res.ok).toBe(false);
    expect(res.tables).toEqual([]);
    expect(res.error).toBeTruthy();
  });

  it('uses a fresh in-memory database on each run', async () => {
    const script = `
      CREATE TABLE session_test (id INTEGER PRIMARY KEY);
      INSERT INTO session_test (id) VALUES (42);
      SELECT id FROM session_test;
    `;
    const first = await runSqlInSandbox(script);
    const second = await runSqlInSandbox(script);

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(second.tables[0]?.rows).toEqual([[42]]);
  });
});

describe('runCompiledCode (Wandbox API)', () => {
  it('recognizes C++ and C as compiled runnable languages', () => {
    expect(isCompiledRunnableLanguage('cpp')).toBe(true);
    expect(isCompiledRunnableLanguage('c')).toBe(true);
    expect(isCompiledRunnableLanguage('sql')).toBe(false);
    expect(isCompiledRunnableLanguage('python')).toBe(false);
  });

  it('sends C++ payload with gcc-head and stdin and returns program_output on success', async () => {
    const cppCode =
      '#include <iostream>\nint main(){int a,b;std::cin>>a>>b;std::cout<<"Sum: "<<a+b<<"\\n";}';
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: '0',
          program_output: 'Sum: 15\n',
          program_error: '',
          compiler_output: '',
          compiler_error: '',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const res = await runCompiledCode({
      language: 'cpp',
      code: cppCode,
      stdin: '7 8\n',
      fileName: 'sum.cpp',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(WANDBOX_COMPILE_URL);
    expect(JSON.parse(String(init.body))).toEqual({
      code: cppCode,
      compiler: 'gcc-head',
      stdin: '7 8\n',
    });
    expect(res).toMatchObject({
      ok: true,
      stage: 'run',
      stdout: 'Sum: 15\n',
      stderr: '',
      exitCode: 0,
      languageVersion: 'gcc-head',
    });
  });

  it('sends C payload with compiler "gcc-head-c" and forwards stdin', async () => {
    const cCode =
      '#include <stdio.h>\nint main(void){int x;scanf("%d",&x);printf("%d\\n",x);return 0;}';
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: '0',
          program_output: '42\n',
          program_error: '',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const res = await runCompiledCode({
      language: 'c',
      code: cCode,
      stdin: '42\n',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      code: cCode,
      compiler: 'gcc-head-c',
      stdin: '42\n',
    });
    expect(res.ok).toBe(true);
    expect(res.stdout).toBe('42\n');
    expect(res.languageVersion).toBe('gcc-head-c');
  });

  it('reports compile stage errors when Wandbox returns compiler_error', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: '1',
          compiler_output: '',
          compiler_error: "prog.cc:1:25: error: expected ';' before 'return'",
          program_output: '',
          program_error: '',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const res = await runCompiledCode({
      language: 'cpp',
      code: 'int main() { int x = 1 return 0; }',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(res.ok).toBe(false);
    expect(res.stage).toBe('compile');
    expect(res.exitCode).toBe(1);
    expect(res.stderr).toContain("expected ';'");
  });

  it('reports runtime errors while preserving program_output and program_error', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          status: '139',
          signal: 'SIGSEGV',
          program_output: 'partial\n',
          program_error: 'Segmentation fault',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const res = await runCompiledCode({
      language: 'cpp',
      code: 'int main() { return 0; }',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(res.ok).toBe(false);
    expect(res.stage).toBe('run');
    expect(res.stdout).toBe('partial\n');
    expect(res.stderr).toBe('Segmentation fault');
    expect(res.exitCode).toBe(139);
    expect(res.signal).toBe('SIGSEGV');
  });

  it('reports network stage errors when Wandbox returns non-2xx HTTP status', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ message: 'Rate limit exceeded' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const res = await runCompiledCode({
      language: 'cpp',
      code: 'int main() { return 0; }',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(res.ok).toBe(false);
    expect(res.stage).toBe('network');
    expect(res.error).toBe('Rate limit exceeded');
  });
});
