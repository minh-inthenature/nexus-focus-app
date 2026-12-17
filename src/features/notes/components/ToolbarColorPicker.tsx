import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Highlighter, RotateCcw } from 'lucide-react';
import {
  COLOR_PALETTE,
  type ColorFormatKind,
  type ColorSwatch,
} from '@/features/notes/utils/markdownFormatting';
import { cn } from '@/utils/cn';

export interface ToolbarColorPickerProps {
  kind: ColorFormatKind;
  label: string;
  activeColor: string;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  onSelectColor: (swatch: ColorSwatch) => void;
  onReset: () => void;
  testId?: string;
}

const POPOVER_WIDTH = 176;
const VIEWPORT_PADDING = 8;

/**
 * Compact toolbar color picker button + theme-aware popover for Text Color
 * and Background Highlight presets, plus a quick Reset button.
 */
export function ToolbarColorPicker({
  kind,
  label,
  activeColor,
  open,
  onToggle,
  onClose,
  onSelectColor,
  onReset,
  testId,
}: ToolbarColorPickerProps) {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState<{ top: number; left: number }>({
    top: 0,
    left: 0,
  });

  useLayoutEffect(() => {
    if (!open || !buttonRef.current) return;

    const updatePosition = () => {
      const btn = buttonRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const maxLeft = Math.max(
        VIEWPORT_PADDING,
        window.innerWidth - POPOVER_WIDTH - VIEWPORT_PADDING,
      );
      const left = Math.min(Math.max(VIEWPORT_PADDING, rect.left), maxLeft);
      const top = rect.bottom + 6;
      setCoords({ top, left });
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (buttonRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      onClose();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onClose]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={onToggle}
        title={label}
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="menu"
        data-testid={testId}
        className={cn(
          'flex h-7 w-7 shrink-0 flex-col items-center justify-center rounded transition-colors duration-100 hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring cursor-pointer',
          open ? 'bg-accent text-accent-foreground' : 'text-muted-foreground',
        )}
      >
        {kind === 'color' ? (
          <span className="flex flex-col items-center leading-none">
            <span className="text-[12px] font-semibold leading-none tracking-tight">
              A
            </span>
            <span
              className="mt-0.5 h-[2.5px] w-3.5 rounded-full border border-black/15 dark:border-white/20"
              style={{ backgroundColor: activeColor }}
              aria-hidden="true"
            />
          </span>
        ) : (
          <span className="flex flex-col items-center leading-none">
            <Highlighter className="h-3.5 w-3.5" aria-hidden="true" />
            <span
              className="mt-[1px] h-[2px] w-3.5 rounded-full border border-black/15 dark:border-white/20"
              style={{ backgroundColor: activeColor }}
              aria-hidden="true"
            />
          </span>
        )}
      </button>

      {open && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={popoverRef}
              role="menu"
              aria-label={kind === 'color' ? 'Text color palette' : 'Highlight palette'}
              data-testid={testId ? `${testId}-popover` : undefined}
              style={{ top: coords.top, left: coords.left, width: POPOVER_WIDTH }}
              onMouseDown={(e) => e.preventDefault()}
              className="fixed z-50 rounded-lg border border-border bg-popover p-2 text-popover-foreground shadow-lg [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210]"
            >
              <div className="mb-1.5 px-0.5 text-[11px] font-medium text-muted-foreground">
                {kind === 'color' ? 'Text color' : 'Highlight'}
              </div>

              <div className="grid grid-cols-5 gap-1.5">
                {COLOR_PALETTE.map((swatch) => {
                  const isActive =
                    activeColor.toLowerCase() === swatch.value.toLowerCase();
                  return (
                    <button
                      key={swatch.value}
                      type="button"
                      role="menuitem"
                      title={swatch.name}
                      aria-label={`${kind === 'color' ? 'Text color' : 'Highlight'} ${swatch.name}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        onSelectColor(swatch);
                        onClose();
                      }}
                      className={cn(
                        'flex h-6 w-6 items-center justify-center rounded-full border transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring cursor-pointer',
                        isActive
                          ? 'ring-2 ring-primary ring-offset-1 ring-offset-popover'
                          : 'border-black/20 dark:border-white/25',
                      )}
                      style={{ backgroundColor: swatch.value }}
                    />
                  );
                })}
              </div>

              <div className="my-1.5 border-t border-border [.forest_&]:border-[#1E2623]" />

              <button
                type="button"
                role="menuitem"
                data-testid={testId ? `${testId}-reset` : undefined}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onReset();
                  onClose();
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span>Clear color / Reset</span>
              </button>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
