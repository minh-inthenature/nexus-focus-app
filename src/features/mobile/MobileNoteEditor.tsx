import { readEditorSelection, saveEditorSelection, useEditorScroll } from '@/features/notes/hooks/useEditorPosition';
import { useNoteDraft } from '@/features/notes/hooks/useNoteDraft';
import { useNoteSearchJump } from '@/features/notes/hooks/useNoteSearchJump';
import { useTextareaSearchJump } from '@/features/notes/hooks/useTextareaSearchJump';
import { NoteSearchPill } from '@/features/notes/components/NoteSearchPill';
import { NoteDraftConflict } from '@/features/notes/components/NoteDraftConflict';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  PanelLeftOpen,
  PanelLeftClose,
  Bold,
  Check,
  CheckSquare,
  ChevronDown,
  Code,
  Copy,
  Eye,
  Folder,
  Heading2,
  IndentIncrease,
  Italic,
  List,
  Pencil,
  Redo2,
  Sigma,
  Star,
  Undo2,
} from 'lucide-react';
import { MarkdownPreview } from '@/features/notes/components/MarkdownPreview';
import { useNoteHistory } from '@/features/notes/hooks/useNoteHistory';
import { useNotesStore } from '@/features/notes/stores/useNotesStore';
import { isCanvasNote } from '@/features/notes/utils/canvasNote';
import {
  applyDelimiterEdit,
  computeMarkdownDelimiterBackspace,
  computeMarkdownDelimiterInput,
} from '@/features/notes/utils/markdownDelimiters';
import {
  applyPlainTextTab,
  countTextMetrics,
  isTextNote,
  togglePlainTextLinePrefix,
} from '@/features/notes/utils/textNote';
import type { NoteRecord } from '@/services';
import { cn } from '@/utils/cn';
import { MobileFolderPickerSheet } from './MobileFolderPickerSheet';

export interface MobileNoteEditorProps {
  noteListOpen: boolean;
  onToggleNoteList: () => void;
  note: NoteRecord;
  onBack: () => void;
  onSelectNote: (noteId: string) => void;
  onFilterByTag: (tagName: string) => void;
}

/**
 * Full-screen distraction-free mobile Markdown reader and editor with safe-area
 * top header and a compact formatting bar anchored cleanly above the soft keyboard.
 */
export function MobileNoteEditor({
  note,
  onBack,
  onSelectNote,
  onFilterByTag,
  noteListOpen,
  onToggleNoteList,
}: MobileNoteEditorProps) {
  const folders = useNotesStore((s) => s.folders);
  const moveNote = useNotesStore((s) => s.moveNote);
  const toggleFavorite = useNotesStore((s) => s.toggleFavorite);
  const resolveWikiLinkTargets = useNotesStore((s) => s.resolveWikiLinkTargets);

  const title = useNoteDraft(note, 'left', null, 'title');
  const draft = useNoteDraft(note, 'left', 600);
  const { content: contentDraft, status: saveStatus, flush: flushContentSave, change: handleContentChange } = draft;
  const [mode, setMode] = useState<'edit' | 'preview'>(
    isCanvasNote(note) ? 'preview' : 'edit',
  );
  const [copied, setCopied] = useState(false);
  const [viewportHeight, setViewportHeight] = useState<number | null>(null);
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);

  const activeFolderName =
    (note.folderId
      ? folders.find((f) => f.id === note.folderId)?.name
      : null) ?? 'Uncategorized';

  const positionKey = `${note.id}:left`;
  const bodyScrollRef = useEditorScroll(positionKey);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const searchJump = useNoteSearchJump(!isCanvasNote(note), mode);
  useTextareaSearchJump(textareaRef, contentDraft, searchJump.request);
  const textareaScrollRef = useEditorScroll(`${positionKey}:textarea`);
  const attachTextarea = useCallback((element: HTMLTextAreaElement | null) => {
    textareaRef.current = element;
    if (!element) return;
    const { start, end } = readEditorSelection(positionKey);
    element.setSelectionRange(start, end);
    const detachScroll = textareaScrollRef(element);
    const saveSelection = () => saveEditorSelection(positionKey, element.selectionStart, element.selectionEnd);
    element.addEventListener('selectionchange', saveSelection);
    return () => {
      detachScroll?.();
      element.removeEventListener('selectionchange', saveSelection);
      textareaRef.current = null;
    };
  }, [positionKey, textareaScrollRef]);
  const copyTimerRef = useRef<number | null>(null);
  const selectionSnapshotRef = useRef<{ start: number; end: number }>({
    start: 0,
    end: 0,
  });
  const pendingPasteRef = useRef(false);

  const { canUndo, canRedo, recordChange, undo, redo, syncExternal } = useNoteHistory({
    noteId: note.id,
    initialContent: contentDraft,
  });

  useEffect(() => {
    syncExternal(contentDraft);
  }, [contentDraft, syncExternal]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Track visualViewport height so keyboard open/close never clips the toolbar
  useEffect(() => {
    if (typeof window === 'undefined' || !window.visualViewport) return undefined;
    const vv = window.visualViewport;
    const syncHeight = () => {
      setViewportHeight(vv.height);
    };
    syncHeight();
    vv.addEventListener('resize', syncHeight);
    return () => {
      vv.removeEventListener('resize', syncHeight);
    };
  }, []);

  const handleTitleBlur = () => {
    const trimmed = title.content.trim();
    if (!trimmed) {
      title.reset();
      return;
    }
    if (trimmed !== title.content) title.change(trimmed);
    void title.flush();
  };

  const handleBack = async () => {
    handleTitleBlur();
    await flushContentSave();
    onBack();
  };

  const restoreMobileSnapshot = (snap: {
    content: string;
    selectionStart: number;
    selectionEnd: number;
  }) => {
    handleContentChange(snap.content);
    window.requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      const len = snap.content.length;
      const start = Math.max(0, Math.min(snap.selectionStart, len));
      const end = Math.max(0, Math.min(snap.selectionEnd, len));
      el.setSelectionRange(start, end);
      selectionSnapshotRef.current = { start, end };
    });
  };

  const handleUndo = () => {
    const snap = undo();
    if (snap) restoreMobileSnapshot(snap);
  };

  const handleRedo = () => {
    const snap = redo();
    if (snap) restoreMobileSnapshot(snap);
  };

  const insertSnippet = (before: string, after = '', placeholder = '') => {
    const el = textareaRef.current;
    const start = el?.selectionStart ?? selectionSnapshotRef.current.start ?? contentDraft.length;
    const end = el?.selectionEnd ?? selectionSnapshotRef.current.end ?? contentDraft.length;
    const selected = contentDraft.slice(start, end) || placeholder;
    const next =
      contentDraft.slice(0, start) +
      before +
      selected +
      after +
      contentDraft.slice(end);
    const cursorPos = start + before.length + selected.length;
    const nextSelStart = start + before.length;
    const nextSelEnd =
      selected === placeholder ? cursorPos : cursorPos + after.length;

    recordChange(
      {
        content: next,
        selectionStart: nextSelStart,
        selectionEnd: nextSelEnd,
      },
      { immediate: true, prevSelection: { start, end } },
    );
    handleContentChange(next);
    window.requestAnimationFrame(() => {
      const activeEl = textareaRef.current;
      if (!activeEl) return;
      activeEl.focus();
      activeEl.setSelectionRange(nextSelStart, nextSelEnd);
      selectionSnapshotRef.current = { start: nextSelStart, end: nextSelEnd };
    });
  };

  const canvasOnly = isCanvasNote(note);
  const textOnly = !canvasOnly && isTextNote(note);
  const plainMetrics = textOnly ? countTextMetrics(contentDraft) : null;

  const applyPlainEdit = (result: {
    value: string;
    selectionStart: number;
    selectionEnd: number;
  }) => {
    const el = textareaRef.current;
    const prevSelection = {
      start: el?.selectionStart ?? selectionSnapshotRef.current.start,
      end: el?.selectionEnd ?? selectionSnapshotRef.current.end,
    };
    recordChange(
      {
        content: result.value,
        selectionStart: result.selectionStart,
        selectionEnd: result.selectionEnd,
      },
      { immediate: true, prevSelection },
    );
    handleContentChange(result.value);
    window.requestAnimationFrame(() => {
      const activeEl = textareaRef.current;
      if (!activeEl) return;
      activeEl.focus();
      activeEl.setSelectionRange(result.selectionStart, result.selectionEnd);
      selectionSnapshotRef.current = {
        start: result.selectionStart,
        end: result.selectionEnd,
      };
    });
  };

  return (
    <div
      className="fixed inset-x-0 top-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-30 flex flex-col bg-[#111614] text-[#E4E8E6]"
      style={viewportHeight ? { height: `calc(${viewportHeight}px - 3.5rem - env(safe-area-inset-bottom))` } : undefined}
    >
      {/* Top Safe-Area Toolbar */}
      <header className="shrink-0 bg-[#0A0E0C] border-b border-[#1E2623] pt-[env(safe-area-inset-top)]">
        <div className="flex items-center gap-2 px-2 h-12">
          <button
            type="button"
            onClick={() => void handleBack()}
            aria-label="Back to notes"
            className="flex items-center gap-1 rounded-lg px-2.5 py-2 text-xs font-medium text-[#8AB8A3] active:bg-[#18221E]"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back</span>
          </button>

          <button
            type="button"
            aria-label={noteListOpen ? 'Focus View · Hide notes list' : 'Split View · Show notes list'}
            aria-expanded={noteListOpen}
            onClick={onToggleNoteList}
            className="grid size-8 shrink-0 place-items-center rounded-md text-[#8AB8A3] hover:bg-[#18221E]"
          >
            {noteListOpen ? <PanelLeftClose className="size-4" /> : <PanelLeftOpen className="size-4" />}
          </button>
          <input
            type="text"
            value={title.content}
            onChange={(e) => title.change(e.target.value)}
            onBlur={handleTitleBlur}
            aria-label="Note title"
            placeholder="Untitled note"
            className="min-w-0 flex-1 bg-transparent text-sm font-medium text-[#E4E8E6] outline-none placeholder:text-[#6E7D76]"
          />

          <span className="text-[11px] text-[#7E8B85] px-1 shrink-0">
            {saveStatus === 'saving' ? (
              'Saving…'
            ) : saveStatus === 'unsaved' ? (
              'Edited'
            ) : (
              <span className="inline-flex items-center gap-0.5 text-[#8AB8A3]">
                <Check className="h-3 w-3" />
              </span>
            )}
          </span>

          <button
            type="button"
            onClick={() => void toggleFavorite(note.id)}
            aria-label={note.isFavorite ? 'Unstar note' : 'Star note'}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#7E8B85] active:bg-[#18221E]"
          >
            <Star
              className={cn(
                'h-4 w-4',
                note.isFavorite && 'fill-[#e5a93c] text-[#e5a93c]',
              )}
            />
          </button>

          {!canvasOnly && !textOnly && (
            <button
              type="button"
              onClick={() => {
                if (mode === 'edit') {
                  void flushContentSave();
                  setMode('preview');
                } else {
                  setMode('edit');
                }
              }}
              aria-label={mode === 'edit' ? 'Preview note' : 'Edit note'}
              className="flex items-center gap-1 rounded-lg border border-[#1E2623] bg-[#161D1A] px-2.5 py-1.5 text-xs font-medium text-[#E4E8E6] active:bg-[#1E2823]"
            >
              {mode === 'edit' ? (
                <>
                  <Eye className="h-3.5 w-3.5" />
                  <span>Preview</span>
                </>
              ) : (
                <>
                  <Pencil className="h-3.5 w-3.5" />
                  <span>Edit</span>
                </>
              )}
            </button>
          )}
        </div>

        {/* Folder Picker Metadata Bar */}
        <div className="flex items-center gap-2 border-t border-[#1E2623]/70 px-4 py-1.5">
          <button
            type="button"
            onClick={() => setFolderPickerOpen(true)}
            data-testid="mobile-editor-folder-pill"
            aria-label="Change note folder"
            className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-[#1E2623] bg-[#0F1412] px-2.5 py-1 text-[11px] font-medium text-[#9DB0A8] transition-colors active:bg-[#18221E]"
          >
            <Folder className="h-3 w-3 shrink-0 text-[#6E9E88]" />
            <span className="truncate">{activeFolderName}</span>
            <ChevronDown className="h-3 w-3 shrink-0 text-[#7E8B85]" />
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <NoteDraftConflict draft={title} />
      <NoteDraftConflict draft={draft} />

      <div className="relative flex min-h-0 flex-1">
        <NoteSearchPill jump={searchJump} />
        <div ref={bodyScrollRef} className="min-w-0 flex-1 overflow-y-auto px-4 py-4">
          {canvasOnly ? (
            <div className="rounded-xl border border-[#1E2623] bg-[#0D1210] p-4 text-xs text-[#7E8B85]">
              Canvas drawings can be viewed and edited on tablet/desktop screens.
            </div>
          ) : !textOnly && mode === 'preview' ? (
            <div className="prose-sm max-w-none text-[#E4E8E6]">
              <MarkdownPreview
                searchJump={searchJump.request}
                content={contentDraft}
                resolveWikiLink={resolveWikiLinkTargets}
                onOpenWikiLink={(target) => {
                  const res = resolveWikiLinkTargets(target);
                  const next = res.exactMatch ?? res.ambiguousMatches[0];
                  if (next) {
                    void flushContentSave().then(() => onSelectNote(next.id));
                  }
                }}
                onClickTag={(tagName) => {
                  void flushContentSave().then(() => {
                    onFilterByTag(tagName);
                    onBack();
                  });
                }}
              />
            </div>
          ) : (
            <textarea
              ref={attachTextarea}
              value={contentDraft}
              onPaste={() => {
                pendingPasteRef.current = true;
              }}
              onSelect={(e) => {
                selectionSnapshotRef.current = {
                  start: e.currentTarget.selectionStart ?? 0,
                  end: e.currentTarget.selectionEnd ?? 0,
                };
              }}
              onChange={(e) => {
                const el = e.currentTarget;
                const nextValue = el.value;
                const nextStart = el.selectionStart ?? nextValue.length;
                const nextEnd = el.selectionEnd ?? nextValue.length;
                const wasPaste = pendingPasteRef.current;
                pendingPasteRef.current = false;
                recordChange(
                  {
                    content: nextValue,
                    selectionStart: nextStart,
                    selectionEnd: nextEnd,
                  },
                  {
                    immediate: wasPaste,
                    prevSelection: selectionSnapshotRef.current,
                  },
                );
                selectionSnapshotRef.current = { start: nextStart, end: nextEnd };
                handleContentChange(nextValue);
              }}
              onKeyDown={(e) => {
                const el = e.currentTarget;
                const start = el.selectionStart ?? 0;
                const end = el.selectionEnd ?? 0;
                selectionSnapshotRef.current = { start, end };

                if ((e.ctrlKey || e.metaKey) && !e.altKey) {
                  const lower = e.key.toLowerCase();
                  if (lower === 'z') {
                    e.preventDefault();
                    if (e.shiftKey) {
                      handleRedo();
                    } else {
                      handleUndo();
                    }
                    return;
                  }
                  if (lower === 'y' && !e.shiftKey) {
                    e.preventDefault();
                    handleRedo();
                    return;
                  }
                }

                if (textOnly) {
                  if (e.key !== 'Tab') return;
                  e.preventDefault();
                  applyPlainEdit(
                    applyPlainTextTab(contentDraft, start, end, e.shiftKey),
                  );
                  return;
                }

                if (e.ctrlKey || e.metaKey || e.altKey) return;

                const edit =
                  e.key === 'Backspace'
                    ? computeMarkdownDelimiterBackspace(contentDraft, start, end)
                    : e.key.length === 1
                      ? computeMarkdownDelimiterInput(
                          contentDraft,
                          start,
                          end,
                          e.key,
                        )
                      : null;

                if (edit) {
                  e.preventDefault();
                  applyPlainEdit({
                    value: applyDelimiterEdit(contentDraft, edit),
                    selectionStart: edit.selectionStart,
                    selectionEnd: edit.selectionEnd,
                  });
                }
              }}
              onBlur={() => void flushContentSave()}
              placeholder={
                textOnly
                  ? 'Write freely — plain text, exact line breaks…'
                  : 'Start writing…'
              }
              aria-label="Note content"
              className={cn(
                'h-full min-h-[240px] w-full resize-none bg-transparent text-[15px] leading-relaxed text-[#E4E8E6] placeholder:text-[#6E7D76] outline-none',
                textOnly && 'whitespace-pre-wrap break-words font-sans',
              )}
            />
          )}
        </div>
      </div>

      {/* Compact Keyboard-Friendly Formatting Bar */}
      {!canvasOnly && (textOnly || mode === 'edit') && (
        <div className="shrink-0 border-t border-[#1E2623] bg-[#0A0E0C] px-2 py-1.5 pb-[calc(0.375rem+env(safe-area-inset-bottom))]">
          {textOnly ? (
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                <button
                  type="button"
                  disabled={!canUndo}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleUndo}
                  aria-label="Undo"
                  data-testid="mobile-editor-undo-btn"
                  className={cn(
                    'flex h-9 min-w-[38px] items-center justify-center rounded-lg px-2 text-xs font-medium transition-opacity active:bg-[#18221E]',
                    canUndo
                      ? 'text-[#E4E8E6]'
                      : 'text-[#A3B0AA] opacity-35 pointer-events-none',
                  )}
                >
                  <Undo2 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={!canRedo}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleRedo}
                  aria-label="Redo"
                  data-testid="mobile-editor-redo-btn"
                  className={cn(
                    'flex h-9 min-w-[38px] items-center justify-center rounded-lg px-2 text-xs font-medium transition-opacity active:bg-[#18221E]',
                    canRedo
                      ? 'text-[#E4E8E6]'
                      : 'text-[#A3B0AA] opacity-35 pointer-events-none',
                  )}
                >
                  <Redo2 className="h-4 w-4" />
                </button>
                <div className="mx-0.5 h-5 w-px shrink-0 bg-[#1E2623]" />
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    const el = textareaRef.current;
                    applyPlainEdit(
                      togglePlainTextLinePrefix(
                        contentDraft,
                        el?.selectionStart ?? contentDraft.length,
                        el?.selectionEnd ?? contentDraft.length,
                        '• ',
                      ),
                    );
                  }}
                  aria-label="Toggle bullet"
                  className="flex h-9 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-[#A3B0AA] active:bg-[#18221E]"
                >
                  <List className="h-4 w-4" />
                  <span>Bullet</span>
                </button>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    const el = textareaRef.current;
                    applyPlainEdit(
                      togglePlainTextLinePrefix(
                        contentDraft,
                        el?.selectionStart ?? contentDraft.length,
                        el?.selectionEnd ?? contentDraft.length,
                        '☐ ',
                      ),
                    );
                  }}
                  aria-label="Toggle checklist"
                  className="flex h-9 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-[#A3B0AA] active:bg-[#18221E]"
                >
                  <CheckSquare className="h-4 w-4" />
                  <span>Check</span>
                </button>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    const el = textareaRef.current;
                    applyPlainEdit(
                      applyPlainTextTab(
                        contentDraft,
                        el?.selectionStart ?? contentDraft.length,
                        el?.selectionEnd ?? contentDraft.length,
                        false,
                      ),
                    );
                  }}
                  aria-label="Indent line"
                  className="flex h-9 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-[#A3B0AA] active:bg-[#18221E]"
                >
                  <IndentIncrease className="h-4 w-4" />
                  <span>Tab</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard
                      ?.writeText(contentDraft)
                      .then(() => {
                        setCopied(true);
                        if (copyTimerRef.current !== null) {
                          window.clearTimeout(copyTimerRef.current);
                        }
                        copyTimerRef.current = window.setTimeout(() => {
                          copyTimerRef.current = null;
                          setCopied(false);
                        }, 1800);
                      })
                      .catch(() => {});
                  }}
                  aria-label="Copy plain text"
                  className="flex h-9 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-[#A3B0AA] active:bg-[#18221E]"
                >
                  {copied ? (
                    <Check className="h-4 w-4 text-emerald-400" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              {plainMetrics && (
                <span className="shrink-0 pr-1 font-mono text-[11px] tabular-nums text-[#7E8B85]">
                  {plainMetrics.lines}L · {plainMetrics.words}W
                </span>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            <button
              type="button"
              disabled={!canUndo}
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleUndo}
              aria-label="Undo"
              data-testid="mobile-editor-undo-btn"
              className={cn(
                'flex h-9 min-w-[38px] items-center justify-center rounded-lg px-2 text-xs font-medium transition-opacity active:bg-[#18221E]',
                canUndo
                  ? 'text-[#E4E8E6]'
                  : 'text-[#A3B0AA] opacity-35 pointer-events-none',
              )}
            >
              <Undo2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              disabled={!canRedo}
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleRedo}
              aria-label="Redo"
              data-testid="mobile-editor-redo-btn"
              className={cn(
                'flex h-9 min-w-[38px] items-center justify-center rounded-lg px-2 text-xs font-medium transition-opacity active:bg-[#18221E]',
                canRedo
                  ? 'text-[#E4E8E6]'
                  : 'text-[#A3B0AA] opacity-35 pointer-events-none',
              )}
            >
              <Redo2 className="h-4 w-4" />
            </button>
            <div className="mx-0.5 h-5 w-px shrink-0 bg-[#1E2623]" />
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insertSnippet('\n## ', '', 'Heading')}
              aria-label="Insert heading"
              className="flex h-9 min-w-[40px] items-center justify-center rounded-lg px-2 text-xs font-medium text-[#A3B0AA] active:bg-[#18221E]"
            >
              <Heading2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insertSnippet('**', '**', 'bold')}
              aria-label="Insert bold"
              className="flex h-9 min-w-[40px] items-center justify-center rounded-lg px-2 text-xs font-medium text-[#A3B0AA] active:bg-[#18221E]"
            >
              <Bold className="h-4 w-4" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insertSnippet('*', '*', 'italic')}
              aria-label="Insert italic"
              className="flex h-9 min-w-[40px] items-center justify-center rounded-lg px-2 text-xs font-medium text-[#A3B0AA] active:bg-[#18221E]"
            >
              <Italic className="h-4 w-4" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insertSnippet('\n- ', '', 'item')}
              aria-label="Insert list"
              className="flex h-9 min-w-[40px] items-center justify-center rounded-lg px-2 text-xs font-medium text-[#A3B0AA] active:bg-[#18221E]"
            >
              <List className="h-4 w-4" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insertSnippet('\n- [ ] ', '', 'task')}
              aria-label="Insert checklist"
              className="flex h-9 min-w-[40px] items-center justify-center rounded-lg px-2 text-xs font-medium text-[#A3B0AA] active:bg-[#18221E]"
            >
              <CheckSquare className="h-4 w-4" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insertSnippet('`', '`', 'code')}
              aria-label="Insert code"
              className="flex h-9 min-w-[40px] items-center justify-center rounded-lg px-2 text-xs font-medium text-[#A3B0AA] active:bg-[#18221E]"
            >
              <Code className="h-4 w-4" />
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insertSnippet('$', '$', 'x^2')}
              aria-label="Insert math"
              className="flex h-9 min-w-[40px] items-center justify-center rounded-lg px-2 text-xs font-medium text-[#A3B0AA] active:bg-[#18221E]"
            >
              <Sigma className="h-4 w-4" />
            </button>
            </div>
          )}
        </div>
      )}

      <MobileFolderPickerSheet
        open={folderPickerOpen}
        title="Move Note to Folder"
        selectedFolderId={note.folderId}
        onSelect={async (folderId) => {
          await moveNote(note.id, folderId);
        }}
        onClose={() => setFolderPickerOpen(false)}
      />
    </div>
  );
}
