import { useEffect, useState, type FormEvent } from 'react';
import { Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import type { SkillRecord } from '@/services';
import { cn } from '@/utils/cn';
import {
  getSkillColorMeta,
  SKILL_COLOR_OPTIONS,
  SKILL_ICON_OPTIONS,
} from '../skillVisuals';

export interface SkillEditorDialogProps {
  open: boolean;
  skill: SkillRecord | null;
  onSave: (payload: {
    name: string;
    description?: string;
    icon: string;
    color: string;
    target_hours?: number | null;
  }) => Promise<void>;
  onDelete?: (skillId: string) => Promise<void>;
  onClose: () => void;
}

/**
 * Modal dialog for creating, editing, or soft-deleting a learning Skill
 * with Lucide icon selection and color preset styling.
 */
export function SkillEditorDialog({
  open,
  skill,
  onSave,
  onDelete,
  onClose,
}: SkillEditorDialogProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [icon, setIcon] = useState('book-open');
  const [color, setColor] = useState('sage');
  const [targetHours, setTargetHours] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setConfirmDelete(false);
    setErrorMsg(null);
    if (skill) {
      setName(skill.name);
      setDescription(skill.description ?? '');
      setIcon(skill.icon || 'book-open');
      setColor(skill.color || 'sage');
      setTargetHours(
        skill.target_hours !== undefined ? String(skill.target_hours) : '',
      );
    } else {
      setName('');
      setDescription('');
      setIcon('book-open');
      setColor('sage');
      setTargetHours('');
    }
  }, [open, skill]);

  const activeColorMeta = getSkillColorMeta(color);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setErrorMsg('Skill name is required.');
      return;
    }

    const parsedHours = targetHours.trim()
      ? Number.parseFloat(targetHours.trim())
      : null;
    if (
      parsedHours !== null &&
      (!Number.isFinite(parsedHours) || parsedHours < 0)
    ) {
      setErrorMsg('Target hours must be a positive number.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      await onSave({
        name: trimmed,
        description: description.trim() || undefined,
        icon,
        color,
        target_hours: parsedHours,
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save skill.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="top-[8%] max-w-md border-border bg-card p-5 [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210]">
        <div>
          <DialogTitle className="text-sm font-semibold text-foreground">
            {skill ? 'Edit Skill' : 'New Skill'}
          </DialogTitle>
          <DialogDescription className="mt-0.5 text-xs text-muted-foreground">
            Track a subject syllabus, linked folders, tasks, and focus hours.
          </DialogDescription>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-4">
          {errorMsg ? (
            <p
              role="alert"
              className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-foreground"
            >
              {errorMsg}
            </p>
          ) : null}

          <div className="space-y-1">
            <label
              htmlFor="skill-name-input"
              className="text-xs font-medium text-muted-foreground"
            >
              Skill name
            </label>
            <input
              id="skill-name-input"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. DSA, Signals & Systems, Linear Algebra"
              autoFocus
              className="h-9 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="skill-desc-input"
              className="text-xs font-medium text-muted-foreground"
            >
              Description (optional)
            </label>
            <textarea
              id="skill-desc-input"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Course scope, textbook reference, or goal..."
              className="w-full resize-none rounded-md border border-border bg-background px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="skill-hours-input"
              className="text-xs font-medium text-muted-foreground"
            >
              Target study hours (optional)
            </label>
            <input
              id="skill-hours-input"
              type="number"
              min={0}
              step="0.5"
              value={targetHours}
              onChange={(e) => setTargetHours(e.target.value)}
              placeholder="e.g. 40"
              className="h-8 w-32 rounded-md border border-border bg-background px-2.5 text-xs text-foreground tabular-nums focus:outline-none focus:ring-1 focus:ring-ring"
            />
          </div>

          <div className="space-y-1.5">
            <span className="text-xs font-medium text-muted-foreground">
              Icon
            </span>
            <div className="grid grid-cols-6 gap-1.5">
              {SKILL_ICON_OPTIONS.map((opt) => {
                const Icon = opt.icon;
                const selected = icon === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setIcon(opt.id)}
                    aria-label={opt.label}
                    aria-pressed={selected}
                    title={opt.label}
                    className={cn(
                      'flex h-9 items-center justify-center rounded-md border transition-colors cursor-pointer',
                      selected
                        ? activeColorMeta.iconClass
                        : 'border-border bg-background text-muted-foreground hover:text-foreground',
                    )}
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="text-xs font-medium text-muted-foreground">
              Accent color
            </span>
            <div className="flex items-center gap-2.5">
              {SKILL_COLOR_OPTIONS.map((opt) => {
                const selected = color === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setColor(opt.id)}
                    aria-label={opt.label}
                    aria-pressed={selected}
                    title={opt.label}
                    className={cn(
                      'flex h-7 w-7 items-center justify-center rounded-full border transition-transform cursor-pointer',
                      selected
                        ? cn('scale-105 border-foreground ring-2', opt.ringClass)
                        : 'border-border/80 hover:scale-105',
                    )}
                  >
                    <span className={cn('h-4 w-4 rounded-full', opt.dotClass)} />
                  </button>
                );
              })}
            </div>
          </div>

          {confirmDelete && skill && onDelete ? (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs">
              <p className="font-medium text-foreground">
                Delete &ldquo;{skill.name}&rdquo; and its syllabus topics?
              </p>
              <div className="mt-2 flex justify-end gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setConfirmDelete(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={submitting}
                  onClick={async () => {
                    setSubmitting(true);
                    try {
                      await onDelete(skill.id);
                      onClose();
                    } finally {
                      setSubmitting(false);
                    }
                  }}
                  className="bg-destructive text-destructive-foreground"
                >
                  Confirm delete
                </Button>
              </div>
            </div>
          ) : null}

          <div className="flex items-center justify-between border-t border-border pt-3">
            {skill && onDelete ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setConfirmDelete(true)}
                className="text-muted-foreground hover:text-destructive"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Delete</span>
              </Button>
            ) : (
              <div />
            )}

            <div className="flex items-center gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={submitting}>
                {skill ? 'Save changes' : 'Create skill'}
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
