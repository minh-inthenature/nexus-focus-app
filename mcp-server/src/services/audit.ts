import { randomUUID } from 'node:crypto';
import type { AuthenticatedMcpContext } from '../types.js';

export interface McpAuditEntry {
  readonly toolName: string;
  readonly entityType: string;
  readonly entityId?: string | null;
  readonly action: 'create' | 'update' | 'checkin' | 'upsert' | 'reject';
  readonly status: 'success' | 'rejected' | 'error';
  readonly summary?: string;
  readonly metadata?: Record<string, unknown>;
}

/**
 * Writes an append-only audit log entry under the caller's RLS-scoped Supabase
 * session. Never stores raw secrets or full note bodies.
 */
export async function recordMcpAuditLog(
  ctx: Pick<AuthenticatedMcpContext, 'userId' | 'supabase'>,
  entry: McpAuditEntry,
): Promise<void> {
  try {
    const { error } = await ctx.supabase.from('mcp_audit_logs').insert({
      id: randomUUID(),
      user_id: ctx.userId,
      tool_name: entry.toolName,
      entity_type: entry.entityType,
      entity_id: entry.entityId ?? null,
      action: entry.action,
      status: entry.status,
      summary: entry.summary ? entry.summary.slice(0, 300) : null,
      metadata: entry.metadata ?? {},
    });

    if (error) {
      console.warn(
        `[nexus-mcp] Audit log insert warning (${entry.toolName}): ${error.message}`,
      );
    }
  } catch (err) {
    console.warn(
      `[nexus-mcp] Audit log skipped (${entry.toolName}): ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }
}
