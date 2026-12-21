import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/utils/cn';

const VIEWPORT_PADDING = 8;

export interface PortalContextMenuProps {
  open: boolean;
  x: number;
  y: number;
  onClose: () => void;
  reclampKey?: string | number;
  ariaLabel: string;
  testId?: string;
  className?: string;
  children: ReactNode;
}

/**
 * Shared portal-rendered floating context menu primitive with viewport clamping,
 * outside-pointer dismissal, Escape key dismissal, and scroll dismissal.
 */
export function PortalContextMenu({
  open,
  x,
  y,
  onClose,
  reclampKey,
  ariaLabel,
  testId,
  className,
  children,
}: PortalContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState<{ left: number; top: number }>({
    left: x,
    top: y,
  });

  useEffect(() => {
    if (!open) return;
    setCoords({ left: x, top: y });
  }, [open, x, y]);

  useLayoutEffect(() => {
    if (!open || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const maxLeft = Math.max(
      VIEWPORT_PADDING,
      window.innerWidth - rect.width - VIEWPORT_PADDING,
    );
    const maxTop = Math.max(
      VIEWPORT_PADDING,
      window.innerHeight - rect.height - VIEWPORT_PADDING,
    );
    const clampedLeft = Math.min(Math.max(VIEWPORT_PADDING, x), maxLeft);
    const clampedTop = Math.min(Math.max(VIEWPORT_PADDING, y), maxTop);
    setCoords({ left: clampedLeft, top: clampedTop });
  }, [open, x, y, reclampKey]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    const handleScroll = () => {
      onClose();
    };

    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [open, onClose]);

  if (!open) return null;

  const content = (
    <div
      ref={menuRef}
      role="menu"
      aria-label={ariaLabel}
      data-testid={testId}
      style={{ left: `${coords.left}px`, top: `${coords.top}px` }}
      onContextMenu={(e) => e.preventDefault()}
      className={cn(
        'fixed z-[90] w-56 rounded-lg border border-[#1E2623] bg-[#0D1210] p-1.5 text-[13px] text-[#E4E8E6] shadow-[0_12px_32px_rgba(0,0,0,0.55)] select-none',
        className,
      )}
    >
      {children}
    </div>
  );

  return typeof document !== 'undefined'
    ? createPortal(content, document.body)
    : content;
}
