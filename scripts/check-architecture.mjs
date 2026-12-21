import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SRC_DIR = path.join(ROOT, 'src');

const DEAD_ARTIFACTS = [
  'public/sql-wasm.wasm',
  'supabase_skills_migration.sql',
];

const CRITICAL_CYCLE_FILES = new Set([
  'src/services/index.ts',
  'src/services/nexusAgentTools.ts',
  'src/app/router.tsx',
]);

const IMPORT_RE =
  /^\s*(?:import|export)\s+(?!type\b)(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/gm;

function walk(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      results.push(...walk(full));
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

function resolveImport(fromFile, specifier) {
  let base;
  if (specifier.startsWith('@/')) {
    base = path.join(SRC_DIR, specifier.slice(2));
  } else if (specifier.startsWith('.')) {
    base = path.resolve(path.dirname(fromFile), specifier);
  } else {
    return null;
  }

  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.tsx'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) {
      return path.relative(ROOT, c).replace(/\\/g, '/');
    }
  }
  return null;
}

let failed = false;

for (const rel of DEAD_ARTIFACTS) {
  if (fs.existsSync(path.join(ROOT, rel))) {
    console.error(`[check:arch] Dead artifact must remain deleted: ${rel}`);
    failed = true;
  }
}

const files = walk(SRC_DIR);
const graph = new Map();

for (const file of files) {
  const rel = path.relative(ROOT, file).replace(/\\/g, '/');
  const content = fs.readFileSync(file, 'utf8');
  const deps = [];
  IMPORT_RE.lastIndex = 0;
  let match;
  while ((match = IMPORT_RE.exec(content)) !== null) {
    const spec = match[1];
    if (!spec) continue;
    const resolved = resolveImport(file, spec);
    if (resolved && resolved !== rel) {
      deps.push(resolved);
    }
  }
  graph.set(rel, [...new Set(deps)]);
}

const visited = new Set();
const inStack = new Set();
const stack = [];
const cycles = [];

function dfs(node) {
  visited.add(node);
  inStack.add(node);
  stack.push(node);

  for (const next of graph.get(node) ?? []) {
    if (!visited.has(next)) {
      dfs(next);
    } else if (inStack.has(next)) {
      const idx = stack.indexOf(next);
      if (idx !== -1) {
        const cycle = stack.slice(idx);
        if (cycle.some((f) => CRITICAL_CYCLE_FILES.has(f))) {
          cycles.push([...cycle, next]);
        }
      }
    }
  }

  stack.pop();
  inStack.delete(node);
}

for (const node of graph.keys()) {
  if (!visited.has(node)) dfs(node);
}

if (cycles.length > 0) {
  console.error('[check:arch] Forbidden circular dependencies detected:');
  for (const cycle of cycles) {
    console.error(`  - ${cycle.join(' -> ')}`);
  }
  failed = true;
}

if (failed) {
  process.exit(1);
}

console.log(
  `[check:arch] OK — scanned ${graph.size} source files; 0 critical cycles; 0 dead artifacts.`,
);
