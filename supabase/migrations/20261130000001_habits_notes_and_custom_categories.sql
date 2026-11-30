-- ==============================================================================
-- Nexus Feature Upgrade: Habit Descriptions & Custom Category Tags
-- ==============================================================================
-- Adds optional `description` notes to `public.habits` and relaxes the strict
-- 4-value category CHECK constraint so users can create custom habit tags.
-- ==============================================================================

ALTER TABLE public.habits
  ADD COLUMN IF NOT EXISTS description text;

ALTER TABLE public.habits
  DROP CONSTRAINT IF EXISTS habits_category_check;
