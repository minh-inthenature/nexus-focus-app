import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'supabase', 'migrations');

function stripSqlComments(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\r\n]*/g, '');
}

function normalizeTableName(raw: string): string {
  const cleaned = raw.replace(/"/g, '').trim().toLowerCase();
  return cleaned.includes('.') ? cleaned : `public.${cleaned}`;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasToRegclassGuard(sql: string, qualifiedTable: string): boolean {
  const candidates = [qualifiedTable];
  if (qualifiedTable.startsWith('public.')) {
    candidates.push(qualifiedTable.slice('public.'.length));
  }
  return candidates.some((name) => {
    const pattern = new RegExp(
      `to_regclass\\s*\\(\\s*'${escapeRegExp(name)}'\\s*\\)\\s+is\\s+not\\s+null`,
      'i',
    );
    return pattern.test(sql);
  });
}

function loadMigrations() {
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith('.sql'))
    .sort();
  return files.map((file) => {
    const fullPath = path.join(MIGRATIONS_DIR, file);
    const raw = fs.readFileSync(fullPath, 'utf8');
    return {
      file,
      raw,
      sql: stripSqlComments(raw),
    };
  });
}

describe('Supabase migration chronological integrity (AUD-017)', () => {
  it('never alters a table before it is created unless guarded by to_regclass', () => {
    const migrations = loadMigrations();
    expect(migrations.length).toBeGreaterThan(0);

    const createdTables = new Set<string>();
    const violations: string[] = [];

    for (const migration of migrations) {
      const createRegex =
        /\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?("?[a-zA-Z0-9_]+"?(?:\."?[a-zA-Z0-9_]+"?)?)/gi;
      for (const match of migration.sql.matchAll(createRegex)) {
        const tableName = match[1];
        if (tableName) {
          createdTables.add(normalizeTableName(tableName));
        }
      }

      const alterRegex =
        /\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?("?[a-zA-Z0-9_]+"?(?:\."?[a-zA-Z0-9_]+"?)?)/gi;
      for (const match of migration.sql.matchAll(alterRegex)) {
        const tableName = match[1];
        if (!tableName) continue;
        const qualified = normalizeTableName(tableName);
        if (!createdTables.has(qualified) && !hasToRegclassGuard(migration.sql, qualified)) {
          violations.push(`${migration.file}: ALTER TABLE ${qualified} before CREATE TABLE`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it('guards 20261126000003_code_notes.sql and declares code note columns in 20261126000004_cloud_notes_sync.sql', () => {
    const migrations = loadMigrations();
    const codeNotes = migrations.find((m) => m.file === '20261126000003_code_notes.sql');
    const cloudNotes = migrations.find((m) => m.file === '20261126000004_cloud_notes_sync.sql');

    expect(codeNotes).toBeDefined();
    expect(cloudNotes).toBeDefined();

    expect(hasToRegclassGuard(codeNotes!.sql, 'public.notes')).toBe(true);
    expect(cloudNotes!.sql).toMatch(/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+public\.notes\b/i);
    expect(cloudNotes!.sql).toMatch(/\bnote_type\s+text\b/i);
    expect(cloudNotes!.sql).toMatch(/\bcode_language\s+text\b/i);
  });
});
