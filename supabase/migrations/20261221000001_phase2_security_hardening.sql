-- ==============================================================================
-- Nexus Phase 2 Security Hardening Migration (AUD-031, AUD-045)
-- ==============================================================================
-- 1. Sets immutable search_path on public.nexus_set_updated_at()
-- 2. Adds missing BEFORE UPDATE triggers on public.skills and public.skill_topics
-- 3. Enforces cross-tenant parent ownership in RLS WITH CHECK policies for
--    habit_logs, skill_topics, tasks, and sync_folders (preserving existing
--    onConflict: 'habit_id,completed_date' backward compatibility)
-- 4. Removes direct authenticated write policies on drive_connections and
--    google_calendar_connections (managed exclusively by Edge Functions)
-- 5. Enables defense-in-depth RLS + REVOKE ALL on private OAuth token/state tables
-- 6. Adds date-format CHECK constraint on public.habit_logs.completed_date
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.nexus_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = pg_catalog.now();
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.skills') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_skills_updated_at ON public.skills;
    CREATE TRIGGER trg_skills_updated_at
      BEFORE UPDATE ON public.skills
      FOR EACH ROW
      EXECUTE FUNCTION public.nexus_set_updated_at();
  END IF;

  IF to_regclass('public.skill_topics') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_skill_topics_updated_at ON public.skill_topics;
    CREATE TRIGGER trg_skill_topics_updated_at
      BEFORE UPDATE ON public.skill_topics
      FOR EACH ROW
      EXECUTE FUNCTION public.nexus_set_updated_at();
  END IF;
END $$;

-- Cross-tenant FK ownership enforcement in RLS WITH CHECK policies (AUD-031)
DO $$
BEGIN
  IF to_regclass('public.habit_logs') IS NOT NULL AND to_regclass('public.habits') IS NOT NULL THEN
    DROP POLICY IF EXISTS "habit_logs_insert_own" ON public.habit_logs;
    CREATE POLICY "habit_logs_insert_own"
      ON public.habit_logs FOR INSERT TO authenticated
      WITH CHECK (
        auth.uid() = user_id
        AND EXISTS (
          SELECT 1 FROM public.habits h
          WHERE h.id = habit_id AND h.user_id = auth.uid()
        )
      );

    DROP POLICY IF EXISTS "habit_logs_update_own" ON public.habit_logs;
    CREATE POLICY "habit_logs_update_own"
      ON public.habit_logs FOR UPDATE TO authenticated
      USING (auth.uid() = user_id)
      WITH CHECK (
        auth.uid() = user_id
        AND EXISTS (
          SELECT 1 FROM public.habits h
          WHERE h.id = habit_id AND h.user_id = auth.uid()
        )
      );

    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'chk_habit_logs_completed_date_format'
    ) THEN
      ALTER TABLE public.habit_logs
        ADD CONSTRAINT chk_habit_logs_completed_date_format
        CHECK (completed_date ~ '^\d{4}-\d{2}-\d{2}$');
    END IF;
  END IF;

  IF to_regclass('public.skill_topics') IS NOT NULL AND to_regclass('public.skills') IS NOT NULL THEN
    DROP POLICY IF EXISTS "skill_topics_insert_own" ON public.skill_topics;
    CREATE POLICY "skill_topics_insert_own"
      ON public.skill_topics FOR INSERT TO authenticated
      WITH CHECK (
        auth.uid() = user_id
        AND EXISTS (
          SELECT 1 FROM public.skills s
          WHERE s.id = skill_id AND s.user_id = auth.uid()
        )
      );

    DROP POLICY IF EXISTS "skill_topics_update_own" ON public.skill_topics;
    CREATE POLICY "skill_topics_update_own"
      ON public.skill_topics FOR UPDATE TO authenticated
      USING (auth.uid() = user_id)
      WITH CHECK (
        auth.uid() = user_id
        AND EXISTS (
          SELECT 1 FROM public.skills s
          WHERE s.id = skill_id AND s.user_id = auth.uid()
        )
      );
  END IF;

  IF to_regclass('public.tasks') IS NOT NULL
    AND to_regclass('public.skills') IS NOT NULL
    AND to_regclass('public.skill_topics') IS NOT NULL
  THEN
    DROP POLICY IF EXISTS "tasks_insert_own" ON public.tasks;
    CREATE POLICY "tasks_insert_own"
      ON public.tasks FOR INSERT TO authenticated
      WITH CHECK (
        auth.uid() = user_id
        AND (
          skill_id IS NULL OR EXISTS (
            SELECT 1 FROM public.skills s
            WHERE s.id = skill_id AND s.user_id = auth.uid()
          )
        )
        AND (
          topic_id IS NULL OR EXISTS (
            SELECT 1 FROM public.skill_topics t
            WHERE t.id = topic_id AND t.user_id = auth.uid()
          )
        )
      );

    DROP POLICY IF EXISTS "tasks_update_own" ON public.tasks;
    CREATE POLICY "tasks_update_own"
      ON public.tasks FOR UPDATE TO authenticated
      USING (auth.uid() = user_id)
      WITH CHECK (
        auth.uid() = user_id
        AND (
          skill_id IS NULL OR EXISTS (
            SELECT 1 FROM public.skills s
            WHERE s.id = skill_id AND s.user_id = auth.uid()
          )
        )
        AND (
          topic_id IS NULL OR EXISTS (
            SELECT 1 FROM public.skill_topics t
            WHERE t.id = topic_id AND t.user_id = auth.uid()
          )
        )
      );
  END IF;

  IF to_regclass('public.sync_folders') IS NOT NULL AND to_regclass('public.skills') IS NOT NULL THEN
    DROP POLICY IF EXISTS "sync_folders_insert_own" ON public.sync_folders;
    CREATE POLICY "sync_folders_insert_own"
      ON public.sync_folders FOR INSERT TO authenticated
      WITH CHECK (
        auth.uid() = user_id
        AND (
          skill_id IS NULL OR EXISTS (
            SELECT 1 FROM public.skills s
            WHERE s.id = skill_id AND s.user_id = auth.uid()
          )
        )
      );

    DROP POLICY IF EXISTS "sync_folders_update_own" ON public.sync_folders;
    CREATE POLICY "sync_folders_update_own"
      ON public.sync_folders FOR UPDATE TO authenticated
      USING (auth.uid() = user_id)
      WITH CHECK (
        auth.uid() = user_id
        AND (
          skill_id IS NULL OR EXISTS (
            SELECT 1 FROM public.skills s
            WHERE s.id = skill_id AND s.user_id = auth.uid()
          )
        )
      );
  END IF;
END $$;

-- Drop client write policies on Edge-Function-managed connection tables (AUD-045)
DO $$
BEGIN
  IF to_regclass('public.drive_connections') IS NOT NULL THEN
    DROP POLICY IF EXISTS "drive_connections_insert_own" ON public.drive_connections;
    DROP POLICY IF EXISTS "drive_connections_update_own" ON public.drive_connections;
    DROP POLICY IF EXISTS "drive_connections_delete_own" ON public.drive_connections;
  END IF;

  IF to_regclass('public.google_calendar_connections') IS NOT NULL THEN
    DROP POLICY IF EXISTS "google_calendar_connections_insert_own" ON public.google_calendar_connections;
    DROP POLICY IF EXISTS "google_calendar_connections_update_own" ON public.google_calendar_connections;
    DROP POLICY IF EXISTS "google_calendar_connections_delete_own" ON public.google_calendar_connections;
  END IF;
END $$;

-- Defense-in-depth RLS + REVOKE ALL on private OAuth state & token tables (AUD-045)
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'private.drive_oauth_states',
    'private.google_drive_tokens',
    'private.calendar_oauth_states',
    'private.google_calendar_tokens'
  ]
  LOOP
    IF to_regclass(tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', tbl);
      EXECUTE format('REVOKE ALL ON TABLE %s FROM anon, authenticated', tbl);
    END IF;
  END LOOP;
END $$;
