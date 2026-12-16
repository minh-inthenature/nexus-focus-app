import { Button } from '@/components/ui/button';
import type { useNoteDraft } from '../hooks/useNoteDraft';

export function NoteDraftConflict({ draft }: { draft: ReturnType<typeof useNoteDraft> }) {
  if (!draft.error) return null;
  return (
    <div role="alert" className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-3 py-2 text-xs">
      <span>{draft.error}</span>
      {draft.conflicted ? (
        <>
          <Button size="sm" variant="outline" onClick={draft.keepDraft}>Save my draft</Button>
          <Button size="sm" variant="ghost" onClick={draft.reset}>Use saved version</Button>
        </>
      ) : (
        <Button size="sm" variant="outline" onClick={draft.retry}>Retry save</Button>
      )}
    </div>
  );
}
