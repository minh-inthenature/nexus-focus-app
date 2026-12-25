-- ==============================================================================
-- Nexus Feature: Cross-Device Active Focus Sessions (`active_focus_sessions`)
-- ==============================================================================
-- Stores the single active (or most recently transitioned) focus session state
-- per user for timestamp-based, real-time synchronization across Desktop and
-- Mobile. Only state transitions are written (never per-second timer ticks).
--
-- Note: `updated_at` is intentionally client-stamped (no BEFORE UPDATE trigger)
-- so offline transitions reconcile deterministically via latest-write-wins.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.active_focus_sessions (
  id uuid NOT NULL,
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  task_id text,
  task_title text,
  mode text NOT NULL DEFAULT 'focus' CHECK (mode IN ('focus', 'break', 'stopwatch')),
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'paused', 'completed', 'cancelled')),
  duration_seconds integer NOT NULL DEFAULT 0 CHECK (duration_seconds >= 0),
  started_at timestamptz NOT NULL DEFAULT now(),
  end_at timestamptz,
  paused_remaining_seconds integer CHECK (paused_remaining_seconds IS NULL OR paused_remaining_seconds >= 0),
  strict_lock_in boolean NOT NULL DEFAULT false,
  source_device text NOT NULL DEFAULT 'desktop',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_active_focus_sessions_updated
  ON public.active_focus_sessions (user_id, updated_at DESC);

ALTER TABLE public.active_focus_sessions REPLICA IDENTITY FULL;

ALTER TABLE public.active_focus_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "active_focus_sessions_select_own" ON public.active_focus_sessions;
CREATE POLICY "active_focus_sessions_select_own"
  ON public.active_focus_sessions FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "active_focus_sessions_insert_own" ON public.active_focus_sessions;
CREATE POLICY "active_focus_sessions_insert_own"
  ON public.active_focus_sessions FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "active_focus_sessions_update_own" ON public.active_focus_sessions;
CREATE POLICY "active_focus_sessions_update_own"
  ON public.active_focus_sessions FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "active_focus_sessions_delete_own" ON public.active_focus_sessions;
CREATE POLICY "active_focus_sessions_delete_own"
  ON public.active_focus_sessions FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime'
  ) AND NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'active_focus_sessions'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.active_focus_sessions;
  END IF;
END $$;
