import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();

function readProjectFile(relativePath: string): string {
  return fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
}

describe('Phase 0 test & CI infrastructure (AUD-027, AUD-047)', () => {
  it('isolates root Vitest from mcp-server and configures vmForks pool', () => {
    const rootVitestConfig = readProjectFile('vitest.config.ts');
    expect(rootVitestConfig).toContain("pool: 'vmForks'");
    expect(rootVitestConfig).toContain("'mcp-server/**'");
    expect(rootVitestConfig).toContain("'src-tauri/**'");
    expect(rootVitestConfig).toContain("'android/**'");

    const tsconfigNode = readProjectFile('tsconfig.node.json');
    expect(tsconfigNode).toContain('"vitest.config.ts"');
  });

  it('keeps mcp-server Vitest config scoped to its own tests directory', () => {
    const mcpVitestConfig = readProjectFile('mcp-server/vitest.config.ts');
    expect(mcpVitestConfig).toContain("include: ['tests/**/*.test.ts']");
  });

  it('removes redundant mcp-server install from desktop-release root install step', () => {
    const releaseWorkflow = readProjectFile('.github/workflows/desktop-release.yml');
    const rootInstallSection = releaseWorkflow.split('Verify Remote MCP Server')[0] ?? '';
    expect(rootInstallSection).not.toContain('npm ci --prefix mcp-server');
  });

  it('defines a pre-merge CI workflow covering web, mcp-server, migrations, and Rust', () => {
    const ciWorkflowPath = path.join(ROOT, '.github/workflows/ci.yml');
    expect(fs.existsSync(ciWorkflowPath)).toBe(true);

    const ciWorkflow = readProjectFile('.github/workflows/ci.yml');
    expect(ciWorkflow).toMatch(/\bpull_request:/);
    expect(ciWorkflow).toContain('npm run typecheck');
    expect(ciWorkflow).toContain('npm test');
    expect(ciWorkflow).toContain('npm run build');
    expect(ciWorkflow).toContain('mcp-server');
    expect(ciWorkflow).toContain('supabase/migrations');
    expect(ciWorkflow).toContain('cargo test');
  });
});
