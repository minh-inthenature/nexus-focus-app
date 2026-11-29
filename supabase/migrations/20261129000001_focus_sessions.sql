-- ==============================================================================
-- Nexus Feature: Minimalist Focus Timer Sessions (`focus_sessions`)
-- ==============================================================================
-- Stores completed focus timer sessions optionally linked to a task UUID,
-- with strict per-user RLS policies so offline sessions sync across devices.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.focus_sessions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  task_id text,
  task_title text,
  duration_minutes integer NOT NULL CHECK (duration_minutes > 0),
  completed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_focus_sessions_user_completed
  ON public.focus_sessions (user_id, completed_at DESC);

ALTER TABLE public.focus_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "focus_sessions_select_own" ON public.focus_sessions;
CREATE POLICY "focus_sessions_select_own"
  ON public.focus_sessions FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "focus_sessions_insert_own" ON public.focus_sessions;
CREATE POLICY "focus_sessions_insert_own"
  ON public.focus_sessions FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "focus_sessions_update_own" ON public.focus_sessions;
CREATE POLICY "focus_sessions_update_own"
  ON public.focus_sessions FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "focus_sessions_delete_own" ON public.focus_sessions;
CREATE POLICY "focus_sessions_delete_own"
  ON public.focus_sessions FOR DELETE TO authenticated
  USING (auth.uid() = user_id);
