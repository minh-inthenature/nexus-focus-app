-- ==============================================================================
-- Nexus MCP Audit Logs Migration (`public.mcp_audit_logs`)
-- ==============================================================================
-- Append-only audit trail for every MCP write operation and rejection.
-- Enforces strict per-user isolation via Row Level Security (`auth.uid() = user_id`)
-- with SELECT and INSERT policies only (no UPDATE or DELETE policies).
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.mcp_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  tool_name text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  action text NOT NULL,
  status text NOT NULL CHECK (status IN ('success', 'rejected', 'error')),
  summary text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mcp_audit_logs_user_created
  ON public.mcp_audit_logs (user_id, created_at DESC);

ALTER TABLE public.mcp_audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "mcp_audit_logs_select_own" ON public.mcp_audit_logs;
CREATE POLICY "mcp_audit_logs_select_own"
  ON public.mcp_audit_logs FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "mcp_audit_logs_insert_own" ON public.mcp_audit_logs;
CREATE POLICY "mcp_audit_logs_insert_own"
  ON public.mcp_audit_logs FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);
