import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (rel: string) =>
  fs.readFileSync(path.resolve(process.cwd(), rel), 'utf8');

describe('AUD-018, AUD-031 & AUD-045 — Edge Function & Postgres security hardening', () => {
  it('validates mimeType, caps base64 length pre-decode, catches invalid base64, and sanitizes errors in google-drive-api', () => {
    const driveApi = read('supabase/functions/google-drive-api/index.ts');
    expect(driveApi).toContain('SAFE_MIME_TYPE_RE');
    expect(driveApi).toContain('mimeType.length > 127');
    expect(driveApi).toContain('base64Data.length > maxEncodedLength');
    expect(driveApi.indexOf('base64Data.length > maxEncodedLength')).toBeLessThan(
      driveApi.indexOf('decodeBase64(base64Data)'),
    );
    expect(driveApi).toContain('Malformed base64 attachment data.');
    expect(driveApi).toContain('safeDecodeURIComponent');
    expect(driveApi).not.toContain('err instanceof Error ? err.message');
  });

  it('uses RFC 7009 POST body revocation, caps calendar pagination, and sanitizes 500 errors', () => {
    const calApi = read('supabase/functions/google-calendar-api/index.ts');
    expect(calApi).toContain('MAX_CALENDAR_PAGES');
    expect(calApi).not.toContain('err instanceof Error ? err.message');

    for (const file of [
      'supabase/functions/google-drive-oauth/index.ts',
      'supabase/functions/google-calendar-oauth/index.ts',
    ]) {
      const src = read(file);
      expect(src).toContain('application/x-www-form-urlencoded');
      expect(src).not.toContain('?token=${encodeURIComponent');
      expect(src).not.toContain('err instanceof Error ? err.message');
    }
  });

  it('hardens RLS parent ownership, search_path, connection write policies, and private tables in Postgres migration', () => {
    const sql = read(
      'supabase/migrations/20261221000001_phase2_security_hardening.sql',
    );
    expect(sql).toContain("SET search_path = ''");
    expect(sql).toContain('trg_skills_updated_at');
    expect(sql).toContain('trg_skill_topics_updated_at');
    expect(sql).toContain('SELECT 1 FROM public.habits h');
    expect(sql).toContain('SELECT 1 FROM public.skills s');
    expect(sql).toContain('SELECT 1 FROM public.skill_topics t');
    expect(sql).toContain('DROP POLICY IF EXISTS "drive_connections_update_own"');
    expect(sql).toContain(
      'DROP POLICY IF EXISTS "google_calendar_connections_update_own"',
    );
    expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('REVOKE ALL ON TABLE %s FROM anon, authenticated');
  });
});
