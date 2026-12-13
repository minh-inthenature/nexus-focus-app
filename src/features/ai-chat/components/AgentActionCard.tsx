import { useState } from 'react';
import {
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  FileText,
  Flame,
  ListChecks,
  Loader2,
  RotateCcw,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import {
  undoAgentAction,
  type AgentActionRecord,
} from '@/services/nexusAgentTools';
import { cn } from '@/utils/cn';

export interface AgentActionCardProps {
  readonly actions: readonly AgentActionRecord[];
}

const ACTION_ICONS = {
  calendar: Calendar,
  tasks: ListChecks,
  note: FileText,
  habit: Flame,
} as const;

/**
 * Compact execution summary card rendered inside a Nexus AI message bubble
 * when the agent executes Dexie write tools, offering navigation and Undo.
 */
export function AgentActionCard({ actions }: AgentActionCardProps) {
  const navigate = useNavigate();
  const [undoneIds, setUndoneIds] = useState<Set<string>>(() => new Set());
  const [undoingId, setUndoingId] = useState<string | null>(null);
  const [undoError, setUndoError] = useState<string | null>(null);

  if (actions.length === 0) return null;

  const handleUndo = async (action: AgentActionRecord) => {
    if (undoneIds.has(action.id) || undoingId) return;
    setUndoingId(action.id);
    setUndoError(null);
    try {
      await undoAgentAction(action);
      setUndoneIds((prev) => new Set(prev).add(action.id));
    } catch (err) {
      setUndoError(
        err instanceof Error ? err.message : 'Failed to undo action.',
      );
    } finally {
      setUndoingId(null);
    }
  };

  return (
    <div
      data-testid="ai-agent-action-card"
      className="mt-2.5 overflow-hidden rounded-xl border border-white/10 bg-[#121514]/85"
    >
      <div className="flex items-center justify-between border-b border-white/10 bg-white/[0.025] px-3 py-1.5">
        <span className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold tracking-tight text-foreground">
          <CheckCircle2
            className="h-3.5 w-3.5 text-emerald-400"
            aria-hidden="true"
          />
          <span>
            Workspace Actions ({actions.length})
          </span>
        </span>
        {undoError ? (
          <span className="truncate text-[10px] text-destructive">
            {undoError}
          </span>
        ) : null}
      </div>

      <div className="divide-y divide-white/[0.06]">
        {actions.map((action) => {
          const Icon = ACTION_ICONS[action.kind];
          const isUndone = undoneIds.has(action.id);
          const isUndoing = undoingId === action.id;

          return (
            <div
              key={action.id}
              className={cn(
                'flex items-center justify-between gap-2 px-3 py-2 text-xs transition-opacity',
                isUndone && 'opacity-55',
              )}
            >
              <button
                type="button"
                disabled={isUndone}
                onClick={() => navigate(action.to)}
                className="group flex min-w-0 flex-1 items-start gap-2 text-left cursor-pointer disabled:cursor-default"
              >
                <Icon
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#e07a5f]"
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1 font-medium text-foreground">
                    <span className={cn('truncate', isUndone && 'line-through')}>
                      {action.title}
                    </span>
                    {!isUndone ? (
                      <ArrowUpRight
                        className="h-3 w-3 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
                        aria-hidden="true"
                      />
                    ) : null}
                  </div>
                  <p className="truncate text-[10.5px] text-muted-foreground">
                    {action.detail}
                  </p>
                </div>
              </button>

              {isUndone ? (
                <span className="shrink-0 rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                  Undone
                </span>
              ) : (
                <button
                  type="button"
                  disabled={Boolean(undoingId)}
                  onClick={() => void handleUndo(action)}
                  title="Undo this action"
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-2 py-1 text-[10px] font-medium text-muted-foreground transition-colors hover:border-[#e07a5f]/40 hover:bg-[#e07a5f]/10 hover:text-foreground disabled:opacity-40 cursor-pointer"
                >
                  {isUndoing ? (
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                  ) : (
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  )}
                  <span>Undo</span>
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
