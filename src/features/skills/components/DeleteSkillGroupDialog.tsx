import { ArrowRight, Trash2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';

export interface DeleteSkillGroupDialogProps {
  readonly open: boolean;
  readonly sectionName: string | null;
  readonly topicCount: number;
  readonly onMoveToGeneral: (sectionName: string) => Promise<void> | void;
  readonly onDeleteAll: (sectionName: string) => Promise<void> | void;
  readonly onClose: () => void;
}

/**
 * Calm Deep Forest Charcoal confirmation dialog for deleting a syllabus group,
 * offering safe reassignment to `General` or deleting the group and its topics.
 */
export function DeleteSkillGroupDialog({
  open,
  sectionName,
  topicCount,
  onMoveToGeneral,
  onDeleteAll,
  onClose,
}: DeleteSkillGroupDialogProps) {
  if (!sectionName) return null;

  const isGeneral = sectionName.trim().toLowerCase() === 'general';

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        aria-label={`Delete group ${sectionName}`}
        className="max-w-sm border-[#1E2623] bg-[#0D1210] p-5 text-[#E4E8E6]"
      >
        <div className="space-y-1.5">
          <DialogTitle className="text-sm font-semibold text-[#E4E8E6]">
            Delete &ldquo;{sectionName}&rdquo;?
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed text-[#7E8B85]">
            This group contains {topicCount}{' '}
            {topicCount === 1 ? 'topic' : 'topics'}. Choose how to handle them:
          </DialogDescription>
        </div>

        <div className="mt-3 space-y-2">
          {!isGeneral ? (
            <button
              type="button"
              data-testid="skill-group-move-general-btn"
              onClick={() => {
                void Promise.resolve(onMoveToGeneral(sectionName)).then(() =>
                  onClose(),
                );
              }}
              className="flex w-full items-center justify-between gap-2 rounded-lg border border-[#1E2623] bg-[#111614] px-3 py-2.5 text-left text-xs font-medium text-[#E4E8E6] transition-colors hover:border-[#6E9E88]/50 hover:bg-[#161D1A] cursor-pointer"
            >
              <div>
                <p className="font-medium text-[#E4E8E6]">
                  Move topics to General
                </p>
                <p className="mt-0.5 text-[11px] font-normal text-[#7E8B85]">
                  Remove this group wrapper and keep all topics intact.
                </p>
              </div>
              <ArrowRight
                className="h-3.5 w-3.5 shrink-0 text-[#6E9E88]"
                aria-hidden="true"
              />
            </button>
          ) : null}

          <button
            type="button"
            data-testid="skill-group-delete-all-btn"
            onClick={() => {
              void Promise.resolve(onDeleteAll(sectionName)).then(() =>
                onClose(),
              );
            }}
            className="flex w-full items-center justify-between gap-2 rounded-lg border border-[#D46A6A]/35 bg-[#D46A6A]/10 px-3 py-2.5 text-left text-xs font-medium text-[#D46A6A] transition-colors hover:border-[#D46A6A]/60 hover:bg-[#D46A6A]/15 cursor-pointer"
          >
            <div>
              <p className="font-medium text-[#D46A6A]">
                Delete group &amp; all topics inside
              </p>
              <p className="mt-0.5 text-[11px] font-normal text-[#D46A6A]/80">
                Removes {topicCount} {topicCount === 1 ? 'topic' : 'topics'} from
                this skill&apos;s syllabus.
              </p>
            </div>
            <Trash2
              className="h-3.5 w-3.5 shrink-0 text-[#D46A6A]"
              aria-hidden="true"
            />
          </button>
        </div>

        <div className="mt-3 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-lg border border-[#1E2623] bg-[#111614] px-3 text-xs font-medium text-[#7E8B85] transition-colors hover:text-[#E4E8E6] cursor-pointer"
          >
            Cancel
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
