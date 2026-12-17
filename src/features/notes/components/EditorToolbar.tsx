import { useRef, useState, type ChangeEvent } from 'react';
import {
  Bold,
  CheckSquare,
  Code,
  FileCode2,
  Heading2,
  Italic,
  Link2,
  List,
  ListOrdered,
  Paperclip,
  Quote,
  Redo2,
  Shapes,
  Sigma,
  Table2,
  Undo2,
  type LucideIcon,
} from 'lucide-react';
import { Separator } from '@/components/ui/separator';
import { AndromedaIcon } from '@/features/ai-chat/components/AndromedaIcon';
import { useAppStore } from '@/stores/useAppStore';
import { cn } from '@/utils/cn';
import type { FormatAction } from './MarkdownEditor';
import { ToolbarColorPicker } from './ToolbarColorPicker';

export interface EditorToolbarProps {
  onFormat: (action: FormatAction) => void;
  onApplyTextColor?: (color: string) => void;
  onApplyHighlight?: (backgroundColor: string, textColor: string) => void;
  onClearColor?: (kind: 'color' | 'highlight') => void;
  onAttachFiles: (files: FileList) => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
}

interface ToolbarAction {
  readonly action: FormatAction;
  readonly label: string;
  readonly icon: LucideIcon;
}

const TEXT_ACTIONS: readonly ToolbarAction[] = [
  { action: 'heading', label: 'Heading', icon: Heading2 },
  { action: 'bold', label: 'Bold (Ctrl+B)', icon: Bold },
  { action: 'italic', label: 'Italic (Ctrl+I)', icon: Italic },
];

const LIST_ACTIONS: readonly ToolbarAction[] = [
  { action: 'ul', label: 'Bullet list', icon: List },
  { action: 'ol', label: 'Numbered list', icon: ListOrdered },
  { action: 'checklist', label: 'Checklist', icon: CheckSquare },
  { action: 'quote', label: 'Blockquote', icon: Quote },
];

const BLOCK_ACTIONS: readonly ToolbarAction[] = [
  { action: 'code', label: 'Inline code', icon: Code },
  { action: 'codeblock', label: 'Code block', icon: FileCode2 },
  { action: 'link', label: 'Link', icon: Link2 },
  { action: 'table', label: 'Table', icon: Table2 },
  { action: 'math', label: 'Math equation', icon: Sigma },
  { action: 'diagram', label: 'Insert Diagram / Sketch', icon: Shapes },
];

function ToolbarButton({
  label,
  icon: Icon,
  onClick,
  disabled = false,
  activeTone = false,
  testId,
}: {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  disabled?: boolean;
  activeTone?: boolean;
  testId?: string;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      title={label}
      aria-label={label}
      data-testid={testId}
      className={cn(
        'flex h-7 w-7 shrink-0 items-center justify-center rounded transition-colors duration-100 hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring cursor-pointer',
        activeTone
          ? 'text-foreground [.forest_&]:text-[#E4E8E6]'
          : 'text-muted-foreground',
        disabled && 'opacity-35 pointer-events-none',
      )}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
  );
}

/**
 * Minimal, single-row Markdown formatting toolbar for common editing actions
 * and local attachment uploads.
 */
export function EditorToolbar({
  onFormat,
  onApplyTextColor,
  onApplyHighlight,
  onClearColor,
  onAttachFiles,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
}: EditorToolbarProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [openPicker, setOpenPicker] = useState<'color' | 'highlight' | null>(null);
  const [lastTextColor, setLastTextColor] = useState('#ff5555');
  const [lastHighlightColor, setLastHighlightColor] = useState('#f1fa8c');

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (event.target.files && event.target.files.length > 0) {
      onAttachFiles(event.target.files);
      event.target.value = '';
    }
  };

  return (
    <div
      role="toolbar"
      aria-label="Markdown formatting"
      className="flex flex-nowrap items-center gap-0.5 overflow-x-auto no-scrollbar border-b border-border bg-background px-2.5 py-1.5 md:flex-wrap md:overflow-visible md:px-4 [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210]"
    >
      <ToolbarButton
        label="Undo (Ctrl+Z)"
        icon={Undo2}
        disabled={!canUndo}
        activeTone={canUndo}
        testId="editor-undo-btn"
        onClick={() => onUndo?.()}
      />
      <ToolbarButton
        label="Redo (Ctrl+Y)"
        icon={Redo2}
        disabled={!canRedo}
        activeTone={canRedo}
        testId="editor-redo-btn"
        onClick={() => onRedo?.()}
      />

      <Separator
        orientation="vertical"
        className="mx-1.5 h-4 shrink-0 [.forest_&]:bg-[#1E2623]"
      />

      {TEXT_ACTIONS.map((item) => (
        <ToolbarButton
          key={item.action}
          label={item.label}
          icon={item.icon}
          onClick={() => onFormat(item.action)}
        />
      ))}

      <ToolbarColorPicker
        kind="color"
        label="Text color"
        activeColor={lastTextColor}
        open={openPicker === 'color'}
        onToggle={() =>
          setOpenPicker((prev) => (prev === 'color' ? null : 'color'))
        }
        onClose={() => setOpenPicker((prev) => (prev === 'color' ? null : prev))}
        onSelectColor={(swatch) => {
          setLastTextColor(swatch.value);
          onApplyTextColor?.(swatch.value);
        }}
        onReset={() => onClearColor?.('color')}
        testId="toolbar-text-color"
      />

      <ToolbarColorPicker
        kind="highlight"
        label="Highlight"
        activeColor={lastHighlightColor}
        open={openPicker === 'highlight'}
        onToggle={() =>
          setOpenPicker((prev) => (prev === 'highlight' ? null : 'highlight'))
        }
        onClose={() =>
          setOpenPicker((prev) => (prev === 'highlight' ? null : prev))
        }
        onSelectColor={(swatch) => {
          setLastHighlightColor(swatch.value);
          onApplyHighlight?.(swatch.value, swatch.highlightTextColor);
        }}
        onReset={() => onClearColor?.('highlight')}
        testId="toolbar-highlight"
      />

      <Separator orientation="vertical" className="mx-1.5 h-4 shrink-0" />

      {LIST_ACTIONS.map((item) => (
        <ToolbarButton
          key={item.action}
          label={item.label}
          icon={item.icon}
          onClick={() => onFormat(item.action)}
        />
      ))}

      <Separator orientation="vertical" className="mx-1.5 h-4 shrink-0" />

      {BLOCK_ACTIONS.map((item) => (
        <ToolbarButton
          key={item.action}
          label={item.label}
          icon={item.icon}
          onClick={() => onFormat(item.action)}
        />
      ))}

      <Separator orientation="vertical" className="mx-1.5 h-4 shrink-0" />

      <input
        ref={fileInputRef}
        type="file"
        multiple
        onChange={handleFileChange}
        className="hidden"
        aria-hidden="true"
      />
      <ToolbarButton
        label="Attach image or file"
        icon={Paperclip}
        onClick={() => fileInputRef.current?.click()}
      />

      <Separator orientation="vertical" className="mx-1.5 h-4 shrink-0" />

      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() =>
          useAppStore
            .getState()
            .triggerAiPrompt(
              'Hãy đọc note đang mở hiện tại, rút ra các đầu việc cần làm và tạo trực tiếp các task vào Nexus Tasks giúp tôi.',
            )
        }
        title="Nexus AI: Extract tasks from this note into Dexie Tasks"
        data-testid="toolbar-ai-extract-tasks"
        className="inline-flex h-7 shrink-0 items-center gap-1 rounded px-2 text-[11px] font-medium text-[#e07a5f] transition-colors hover:bg-[#e07a5f]/12 cursor-pointer"
      >
        <AndromedaIcon className="h-3.5 w-3.5" />
        <span>Extract Tasks</span>
      </button>

      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() =>
          useAppStore
            .getState()
            .triggerAiPrompt(
              'Hãy đọc note đang mở hiện tại, tóm tắt gọn các ý chính và đề xuất cấu trúc Markdown/KaTeX rõ ràng hơn (nếu cần hãy cập nhật/bổ sung mục tóm tắt vào cuối note).',
            )
        }
        title="Nexus AI: Summarize or format this note"
        data-testid="toolbar-ai-summarize-note"
        className="inline-flex h-7 shrink-0 items-center gap-1 rounded px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-white/[0.06] hover:text-foreground cursor-pointer"
      >
        <AndromedaIcon className="h-3.5 w-3.5 text-[#e07a5f]" />
        <span>Summarize / Format</span>
      </button>
    </div>
  );
}
