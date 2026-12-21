-- ==============================================================================
-- Nexus Dedicated Code Note Support Migration (`note_type` & `code_language`)
-- ==============================================================================
-- Guarded for fresh databases where `public.notes` is created in
-- `20261126000004_cloud_notes_sync.sql` (which already includes both columns).
DO $$
BEGIN
  IF to_regclass('public.notes') IS NOT NULL THEN
    ALTER TABLE public.notes
      ADD COLUMN IF NOT EXISTS note_type text NOT NULL DEFAULT 'markdown',
      ADD COLUMN IF NOT EXISTS code_language text;
  END IF;
END $$;
