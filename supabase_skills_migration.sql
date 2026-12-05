-- ==============================================================================
-- Nexus Feature: Skills (Learning & Syllabus Tracker)
-- ==============================================================================
-- Idempotent Supabase SQL migration matching exact remote table names & payloads:
--   * public.skills        <- src/services/storage/skills.repository.ts
--   * public.skill_topics  <- src/services/storage/skills.repository.ts
--   * public.tasks         <- src/services/sync/conflictResolver.ts & syncExecutor.ts
--   * public.sync_folders  <- src/services/sync/syncExecutor.ts
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.nexus_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- ------------------------------------------------------------------------------
-- 1. public.skills
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.skills (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text,
  icon text NOT NULL DEFAULT 'book-open',
  color text NOT NULL DEFAULT 'sage',
  target_hours double precision,
  mindmap_data jsonb DEFAULT '{}'::jsonb,
  order_index integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

ALTER TABLE public.skills
  ADD COLUMN IF NOT EXISTS mindmap_data jsonb DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_skills_user_order
  ON public.skills (user_id, order_index);

CREATE INDEX IF NOT EXISTS idx_skills_user_updated
  ON public.skills (user_id, updated_at DESC);

ALTER TABLE public.skills ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own skills" ON public.skills;
DROP POLICY IF EXISTS "skills_select_own" ON public.skills;
CREATE POLICY "skills_select_own"
  ON public.skills FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "skills_insert_own" ON public.skills;
CREATE POLICY "skills_insert_own"
  ON public.skills FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "skills_update_own" ON public.skills;
CREATE POLICY "skills_update_own"
  ON public.skills FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "skills_delete_own" ON public.skills;
CREATE POLICY "skills_delete_own"
  ON public.skills FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

-- ------------------------------------------------------------------------------
-- 2. public.skill_topics
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.skill_topics (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  skill_id uuid NOT NULL REFERENCES public.skills(id) ON DELETE CASCADE,
  section_name text NOT NULL DEFAULT 'General',
  title text NOT NULL,
  progress_note text,
  is_completed boolean NOT NULL DEFAULT false,
  completed_at timestamptz,
  order_index integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

ALTER TABLE public.skill_topics
  ADD COLUMN IF NOT EXISTS progress_note text;

CREATE INDEX IF NOT EXISTS idx_skill_topics_skill_order
  ON public.skill_topics (skill_id, order_index);

CREATE INDEX IF NOT EXISTS idx_skill_topics_user_updated
  ON public.skill_topics (user_id, updated_at DESC);

ALTER TABLE public.skill_topics ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own skill topics" ON public.skill_topics;
DROP POLICY IF EXISTS "skill_topics_select_own" ON public.skill_topics;
CREATE POLICY "skill_topics_select_own"
  ON public.skill_topics FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "skill_topics_insert_own" ON public.skill_topics;
CREATE POLICY "skill_topics_insert_own"
  ON public.skill_topics FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "skill_topics_update_own" ON public.skill_topics;
CREATE POLICY "skill_topics_update_own"
  ON public.skill_topics FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "skill_topics_delete_own" ON public.skill_topics;
CREATE POLICY "skill_topics_delete_own"
  ON public.skill_topics FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

-- ------------------------------------------------------------------------------
-- 3. public.tasks -> add nullable skill_id & topic_id
-- ------------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.tasks') IS NOT NULL THEN
    ALTER TABLE public.tasks
      ADD COLUMN IF NOT EXISTS skill_id uuid REFERENCES public.skills(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS topic_id uuid REFERENCES public.skill_topics(id) ON DELETE SET NULL;

    CREATE INDEX IF NOT EXISTS idx_tasks_skill_id
      ON public.tasks (user_id, skill_id);

    CREATE INDEX IF NOT EXISTS idx_tasks_topic_id
      ON public.tasks (user_id, topic_id);
  END IF;
END $$;

-- ------------------------------------------------------------------------------
-- 4. public.sync_folders (actual remote folders table) -> ensure exists + add skill_id
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.sync_folders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  local_folder_id text NOT NULL,
  name text NOT NULL,
  parent_folder_id text,
  revision integer NOT NULL DEFAULT 1,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_sync_folders_user_local UNIQUE (user_id, local_folder_id)
);

CREATE INDEX IF NOT EXISTS idx_sync_folders_user_id
  ON public.sync_folders (user_id);

DROP TRIGGER IF EXISTS trg_sync_folders_updated_at ON public.sync_folders;
CREATE TRIGGER trg_sync_folders_updated_at
  BEFORE UPDATE ON public.sync_folders
  FOR EACH ROW
  EXECUTE FUNCTION public.nexus_set_updated_at();

ALTER TABLE public.sync_folders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sync_folders_select_own" ON public.sync_folders;
CREATE POLICY "sync_folders_select_own"
  ON public.sync_folders FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "sync_folders_insert_own" ON public.sync_folders;
CREATE POLICY "sync_folders_insert_own"
  ON public.sync_folders FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "sync_folders_update_own" ON public.sync_folders;
CREATE POLICY "sync_folders_update_own"
  ON public.sync_folders FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "sync_folders_delete_own" ON public.sync_folders;
CREATE POLICY "sync_folders_delete_own"
  ON public.sync_folders FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

ALTER TABLE public.sync_folders
  ADD COLUMN IF NOT EXISTS skill_id uuid REFERENCES public.skills(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_sync_folders_skill_id
  ON public.sync_folders (user_id, skill_id);
