-- ==============================================================================
-- Nexus Feature: Focus Shield Blocklist (`focus_blocklist`)
-- ==============================================================================
-- Stores user-maintained distracting apps/websites/domains for Focus Lock-In
-- mode with strict per-user RLS policies so blocklists sync across devices.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.focus_blocklist (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  label text NOT NULL,
  kind text NOT NULL DEFAULT 'website',
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_focus_blocklist_user_updated
  ON public.focus_blocklist (user_id, updated_at DESC);

ALTER TABLE public.focus_blocklist ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "focus_blocklist_select_own" ON public.focus_blocklist;
CREATE POLICY "focus_blocklist_select_own"
  ON public.focus_blocklist FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "focus_blocklist_insert_own" ON public.focus_blocklist;
CREATE POLICY "focus_blocklist_insert_own"
  ON public.focus_blocklist FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "focus_blocklist_update_own" ON public.focus_blocklist;
CREATE POLICY "focus_blocklist_update_own"
  ON public.focus_blocklist FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "focus_blocklist_delete_own" ON public.focus_blocklist;
CREATE POLICY "focus_blocklist_delete_own"
  ON public.focus_blocklist FOR DELETE TO authenticated
  USING (auth.uid() = user_id);
