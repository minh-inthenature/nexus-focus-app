import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bold,
  ClipboardPaste,
  Code,
  Copy,
  Heading2,
  Italic,
  Link2,
  List,
  ListPlus,
  Scissors,
  Sigma,
  SquareCheck,
  Strikethrough,
  Table2,
  TextSelect,
} from 'lucide-react';
import type { FormatAction } from './MarkdownEditor';

export interface EditorContextMenuState {
  readonly x: number;
  readonly y: number;
  readonly hasSelection: boolean;
  readonly selectedText: string;
}

export interface EditorContextMenuProps {
  menu: EditorContextMenuState | null;
  mode: 'markdown' | 'text';
  onClose: () => void;
  onRestoreFocus?: () => void;
  onFormatMarkdown?: (action: FormatAction) => void;
  onTextPrefix?: (prefix: '• ' | '☐ ') => void;
  onCut: () => Promise<void> | void;
  onCopy: () => Promise<void> | void;
  onPaste: () => Promise<void> | void;
  onSelectAll: () => void;
  onCreateTaskFromSelection?: (selectedText: string) => Promise<void> | void;
}

const VIEWPORT_PADDING = 8;

/**
 * Minimalist right-click context menu for Markdown and plain-text Note editors.
 * Matches NoteContextMenu's Deep Forest Charcoal design tokens and clamps cleanly
 * within the viewport.
 */
export function EditorContextMenu({
  menu,
  mode,
  onClose,
  onRestoreFocus,
  onFormatMarkdown,
  onTextPrefix,
  onCut,
  onCopy,
  onPaste,
  onSelectAll,
  onCreateTaskFromSelection,
}: EditorContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState<{ left: number; top: number }>({
    left: 0,
    top: 0,
  });

  useEffect(() => {
    if (!menu) return;
    setCoords({ left: menu.x, top: menu.y });
  }, [menu]);

  useLayoutEffect(() => {
    if (!menu || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const maxLeft = Math.max(
      VIEWPORT_PADDING,
      window.innerWidth - rect.width - VIEWPORT_PADDING,
    );
    const maxTop = Math.max(
      VIEWPORT_PADDING,
      window.innerHeight - rect.height - VIEWPORT_PADDING,
    );
    setCoords({
      left: Math.min(Math.max(VIEWPORT_PADDING, menu.x), maxLeft),
      top: Math.min(Math.max(VIEWPORT_PADDING, menu.y), maxTop),
    });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        onRestoreFocus?.();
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
  }, [menu, onClose, onRestoreFocus]);

  if (!menu) return null;

  const isMac =
    typeof navigator !== 'undefined' &&
    /mac/i.test(navigator.platform || navigator.userAgent);
  const modLabel = isMac ? '⌘' : 'Ctrl+';

  const runAndClose = async (fn: () => Promise<void> | void) => {
    try {
      await fn();
    } finally {
      onClose();
      onRestoreFocus?.();
    }
  };

  const canCreateTask =
    menu.hasSelection &&
    menu.selectedText.trim().length > 0 &&
    Boolean(onCreateTaskFromSelection);

  const content = (
    <div
      ref={menuRef}
      role="menu"
      aria-label="Editor context menu"
      data-testid="editor-context-menu"
      style={{ left: `${coords.left}px`, top: `${coords.top}px` }}
      onMouseDown={(e) => e.preventDefault()}
      onContextMenu={(e) => e.preventDefault()}
      className="fixed z-[90] w-60 rounded-lg border border-[#1E2623] bg-[#0D1210] p-1.5 text-[13px] text-[#E4E8E6] shadow-[0_12px_32px_rgba(0,0,0,0.55)] select-none"
    >
      {/* Quick Format Row (shown when text is selected in Markdown notes) */}
      {mode === 'markdown' && menu.hasSelection && onFormatMarkdown ? (
        <>
          <div
            data-testid="editor-quick-format-row"
            className="grid grid-cols-6 gap-0.5 px-0.5 pb-1"
          >
            <button
              type="button"
              role="menuitem"
              aria-label="Bold"
              title={`Bold (${modLabel}B)`}
              onClick={() => void runAndClose(() => onFormatMarkdown('bold'))}
              className="flex h-7 items-center justify-center rounded-md text-[#E4E8E6] transition-colors hover:bg-white/[0.06] cursor-pointer"
            >
              <Bold className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              role="menuitem"
              aria-label="Italic"
              title={`Italic (${modLabel}I)`}
              onClick={() => void runAndClose(() => onFormatMarkdown('italic'))}
              className="flex h-7 items-center justify-center rounded-md text-[#E4E8E6] transition-colors hover:bg-white/[0.06] cursor-pointer"
            >
              <Italic className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              role="menuitem"
              aria-label="Strikethrough"
              title="Strikethrough"
              onClick={() =>
                void runAndClose(() => onFormatMarkdown('strikethrough'))
              }
              className="flex h-7 items-center justify-center rounded-md text-[#E4E8E6] transition-colors hover:bg-white/[0.06] cursor-pointer"
            >
              <Strikethrough className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              role="menuitem"
              aria-label="Inline Code"
              title="Inline Code"
              onClick={() => void runAndClose(() => onFormatMarkdown('code'))}
              className="flex h-7 items-center justify-center rounded-md text-[#E4E8E6] transition-colors hover:bg-white/[0.06] cursor-pointer"
            >
              <Code className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              role="menuitem"
              aria-label="Inline Math"
              title="Inline Math / LaTeX ($...$)"
              onClick={() =>
                void runAndClose(() => onFormatMarkdown('inline-math'))
              }
              className="flex h-7 items-center justify-center rounded-md text-[#E4E8E6] transition-colors hover:bg-white/[0.06] cursor-pointer"
            >
              <Sigma className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              role="menuitem"
              aria-label="Insert Link"
              title="Link ([text](url))"
              onClick={() => void runAndClose(() => onFormatMarkdown('link'))}
              className="flex h-7 items-center justify-center rounded-md text-[#E4E8E6] transition-colors hover:bg-white/[0.06] cursor-pointer"
            >
              <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
          <div className="my-1 h-px bg-[#1E2623]" role="separator" />
        </>
      ) : null}

      {/* Block / Line Actions */}
      {mode === 'markdown' && onFormatMarkdown ? (
        <div className="space-y-0.5">
          <button
            type="button"
            role="menuitem"
            onClick={() => void runAndClose(() => onFormatMarkdown('heading'))}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] text-[#E4E8E6] transition-colors hover:bg-white/[0.06] cursor-pointer"
          >
            <Heading2 className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]" aria-hidden="true" />
            <span>Heading</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => void runAndClose(() => onFormatMarkdown('ul'))}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] text-[#E4E8E6] transition-colors hover:bg-white/[0.06] cursor-pointer"
          >
            <List className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]" aria-hidden="true" />
            <span>Bullet List</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => void runAndClose(() => onFormatMarkdown('checklist'))}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] text-[#E4E8E6] transition-colors hover:bg-white/[0.06] cursor-pointer"
          >
            <SquareCheck className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]" aria-hidden="true" />
            <span>Checklist</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => void runAndClose(() => onFormatMarkdown('math'))}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] text-[#E4E8E6] transition-colors hover:bg-white/[0.06] cursor-pointer"
          >
            <Sigma className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]" aria-hidden="true" />
            <span>Math Block</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => void runAndClose(() => onFormatMarkdown('table'))}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] text-[#E4E8E6] transition-colors hover:bg-white/[0.06] cursor-pointer"
          >
            <Table2 className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]" aria-hidden="true" />
            <span>Insert Table</span>
          </button>
        </div>
      ) : mode === 'text' && onTextPrefix ? (
        <div className="space-y-0.5">
          <button
            type="button"
            role="menuitem"
            onClick={() => void runAndClose(() => onTextPrefix('• '))}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] text-[#E4E8E6] transition-colors hover:bg-white/[0.06] cursor-pointer"
          >
            <List className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]" aria-hidden="true" />
            <span>Bullet List</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => void runAndClose(() => onTextPrefix('☐ '))}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] text-[#E4E8E6] transition-colors hover:bg-white/[0.06] cursor-pointer"
          >
            <SquareCheck className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]" aria-hidden="true" />
            <span>Checklist</span>
          </button>
        </div>
      ) : null}

      <div className="my-1 h-px bg-[#1E2623]" role="separator" />

      {/* Clipboard & Selection Actions */}
      <div className="space-y-0.5">
        <button
          type="button"
          role="menuitem"
          disabled={!menu.hasSelection}
          onClick={() => void runAndClose(onCut)}
          className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] text-[#E4E8E6] transition-colors hover:bg-white/[0.06] disabled:pointer-events-none disabled:opacity-40 cursor-pointer"
        >
          <span className="flex items-center gap-2.5">
            <Scissors className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]" aria-hidden="true" />
            <span>Cut</span>
          </span>
          <span className="text-[11px] text-[#7E8B85]">{modLabel}X</span>
        </button>

        <button
          type="button"
          role="menuitem"
          disabled={!menu.hasSelection}
          onClick={() => void runAndClose(onCopy)}
          className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] text-[#E4E8E6] transition-colors hover:bg-white/[0.06] disabled:pointer-events-none disabled:opacity-40 cursor-pointer"
        >
          <span className="flex items-center gap-2.5">
            <Copy className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]" aria-hidden="true" />
            <span>Copy</span>
          </span>
          <span className="text-[11px] text-[#7E8B85]">{modLabel}C</span>
        </button>

        <button
          type="button"
          role="menuitem"
          onClick={() => void runAndClose(onPaste)}
          className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] text-[#E4E8E6] transition-colors hover:bg-white/[0.06] cursor-pointer"
        >
          <span className="flex items-center gap-2.5">
            <ClipboardPaste className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]" aria-hidden="true" />
            <span>Paste</span>
          </span>
          <span className="text-[11px] text-[#7E8B85]">{modLabel}V</span>
        </button>

        <button
          type="button"
          role="menuitem"
          onClick={() => void runAndClose(onSelectAll)}
          className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] text-[#E4E8E6] transition-colors hover:bg-white/[0.06] cursor-pointer"
        >
          <span className="flex items-center gap-2.5">
            <TextSelect className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]" aria-hidden="true" />
            <span>Select All</span>
          </span>
          <span className="text-[11px] text-[#7E8B85]">{modLabel}A</span>
        </button>
      </div>

      {/* Productivity Action: Create Task from Selection */}
      {canCreateTask && onCreateTaskFromSelection ? (
        <>
          <div className="my-1 h-px bg-[#1E2623]" role="separator" />
          <button
            type="button"
            role="menuitem"
            data-testid="editor-create-task-action"
            onClick={() =>
              void runAndClose(() => onCreateTaskFromSelection(menu.selectedText))
            }
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] text-[#E4E8E6] transition-colors hover:bg-white/[0.06] cursor-pointer"
          >
            <ListPlus className="h-3.5 w-3.5 shrink-0 text-[#8AB8A3]" aria-hidden="true" />
            <span>Create Task from Selection</span>
          </button>
        </>
      ) : null}
    </div>
  );

  return typeof document !== 'undefined'
    ? createPortal(content, document.body)
    : content;
}
