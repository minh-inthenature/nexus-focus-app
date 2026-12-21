import { readEditorSelection, saveEditorSelection } from '../hooks/useEditorPosition';
import { useNoteSearchFlash, type NoteSearchRequest } from '../hooks/useNoteSearchJump';
import { findNoteMatches } from '../utils/noteSearchJump';
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import {
  autocompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from '@codemirror/autocomplete';
import {
  defaultKeymap,
  indentWithTab,
} from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import {
  HighlightStyle,
  syntaxHighlighting,
} from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import {
  Annotation,
  Compartment,
  EditorSelection,
  EditorState,
  StateField,
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  MatchDecorator,
  ViewPlugin,
  WidgetType,
  type ViewUpdate,
  keymap,
  placeholder as cmPlaceholder,
} from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { useNoteHistory } from '@/features/notes/hooks/useNoteHistory';
import {
  createInlineDiagramMarkdown,
  findExcalidrawBlocks,
  getCanvasElementCount,
} from '@/features/notes/utils/canvasNote';
import { renderExcalidrawSvg } from '@/features/notes/utils/excalidrawSvg';
import {
  computeMarkdownDelimiterBackspace,
  computeMarkdownDelimiterInput,
} from '@/features/notes/utils/markdownDelimiters';
import {
  computeColorWrap,
  computeStripColorTag,
  computeToggleWrap,
} from '@/features/notes/utils/markdownFormatting';
import { useTheme } from '@/hooks/useTheme';
import { buildFolderPathMap, type FolderRecord, type NoteRecord } from '@/services';
import type { ResolvedTheme } from '@/types/theme';
import {
  EditorContextMenu,
  type EditorContextMenuState,
} from './EditorContextMenu';

export type FormatAction =
  | 'heading'
  | 'bold'
  | 'italic'
  | 'strikethrough'
  | 'inline-math'
  | 'ul'
  | 'ol'
  | 'checklist'
  | 'quote'
  | 'code'
  | 'codeblock'
  | 'link'
  | 'table'
  | 'math'
  | 'diagram';

export interface MarkdownEditorHandle {
  applyFormat: (action: FormatAction) => void;
  applyTextColor: (color: string) => void;
  applyHighlight: (backgroundColor: string, textColor?: string) => void;
  clearColorFormatting: (kind: 'color' | 'highlight') => void;
  insertText: (text: string) => void;
  replaceRange: (from: number, to: number, text: string) => void;
  undo: () => void;
  redo: () => void;
  focus: () => void;
}

const programmaticSync = Annotation.define<boolean>();
const immediateHistory = Annotation.define<boolean>();

export interface DiagramEditRequest {
  readonly from: number;
  readonly to: number;
  readonly rawJson: string;
}

export interface MarkdownEditorProps {
  searchJump?: NoteSearchRequest;
  noteId: string;
  positionKey?: string;
  value: string;
  notes: readonly NoteRecord[];
  folders: readonly FolderRecord[];
  onChange: (nextValue: string) => void;
  onTogglePreview: () => void;
  onEditDiagram?: (request: DiagramEditRequest) => void;
  onCreateTaskFromSelection?: (selectedText: string) => Promise<void> | void;
  onPasteImage?: (file: File) => Promise<void> | void;
  onHistoryChange?: (state: { canUndo: boolean; canRedo: boolean }) => void;
}

function buildEditorTheme(theme: ResolvedTheme) {
  const isDark = theme !== 'light';
  const isForest = theme === 'forest';
  const ink = isForest ? '#e4e8e6' : isDark ? '#eceae4' : '#1f1e1c';
  const tooltipBg = isForest ? '#0d1210' : isDark ? '#272623' : '#ffffff';
  const tooltipBorder = isForest
    ? '#1e2623'
    : isDark
      ? 'rgba(236, 234, 228, 0.08)'
      : 'rgba(31, 30, 28, 0.09)';

  return EditorView.theme(
    {
      '&': {
        backgroundColor: 'transparent',
        color: ink,
        fontSize: '15px',
        height: '100%',
      },
      '.cm-scroller': {
        fontFamily: 'var(--font-sans)',
        lineHeight: '1.75',
        overflow: 'auto',
      },
      '.cm-content': {
        padding: '16px 0 64px 0',
        caretColor: isDark ? '#d97757' : '#c86445',
      },
      '.cm-line': {
        padding: '0 2px',
      },
      '&.cm-focused': {
        outline: 'none',
      },
      '.cm-cursor, .cm-dropCursor': {
        borderLeftColor: isDark ? '#d97757' : '#c86445',
        borderLeftWidth: '1.5px',
      },
      '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
        {
          backgroundColor: isDark
            ? 'rgba(217, 119, 87, 0.22)'
            : 'rgba(200, 100, 69, 0.16)',
        },
      '.cm-activeLine': {
        backgroundColor: isForest
          ? 'rgba(255, 255, 255, 0.025)'
          : isDark
            ? 'rgba(236, 234, 228, 0.03)'
            : 'rgba(31, 30, 28, 0.025)',
      },
      '.cm-placeholder': {
        color: isForest ? '#6e7d76' : isDark ? '#6b6860' : '#8a867e',
      },
      '.cm-tooltip': {
        backgroundColor: tooltipBg,
        border: `1px solid ${tooltipBorder}`,
        borderRadius: '10px',
        color: ink,
      },
      '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
        backgroundColor: isForest ? '#18221e' : isDark ? '#383632' : '#e7e3d9',
        color: ink,
      },
      '.cm-tooltip-autocomplete .cm-completionDetail': {
        color: isForest ? '#7e8b85' : isDark ? '#9b978e' : '#6b6860',
        fontSize: '11px',
        marginLeft: '8px',
      },
      '.cm-nexus-wikilink': {
        color: isDark ? '#d97757' : '#c86445',
        textDecoration: 'underline',
        textDecorationColor: isDark
          ? 'rgba(217, 119, 87, 0.45)'
          : 'rgba(200, 100, 69, 0.45)',
        textUnderlineOffset: '3px',
      },
      '.cm-nexus-tag': {
        color: isForest ? '#8ab8a3' : isDark ? '#74c69d' : '#2d6a4f',
        backgroundColor: isForest
          ? 'rgba(138, 184, 163, 0.12)'
          : isDark
            ? 'rgba(36, 76, 58, 0.55)'
            : 'rgba(228, 242, 234, 0.9)',
        borderRadius: '4px',
        padding: '0 4px',
      },
    },
    { dark: isDark },
  );
}

function buildHighlightStyle(theme: ResolvedTheme) {
  const isDark = theme !== 'light';
  const isForest = theme === 'forest';
  const headingInk = isForest ? '#e4e8e6' : isDark ? '#eceae4' : '#1f1e1c';
  return HighlightStyle.define([
    {
      tag: tags.heading1,
      fontFamily: 'var(--font-serif)',
      fontSize: '1.5em',
      fontWeight: '500',
      letterSpacing: '-0.02em',
      color: headingInk,
    },
    {
      tag: tags.heading2,
      fontSize: '1.25em',
      fontWeight: '600',
      color: headingInk,
    },
    {
      tag: [tags.heading3, tags.heading4, tags.heading5, tags.heading6],
      fontSize: '1.08em',
      fontWeight: '600',
      color: headingInk,
    },
    { tag: tags.strong, fontWeight: '600' },
    { tag: tags.emphasis, fontStyle: 'italic' },
    { tag: tags.strikethrough, textDecoration: 'line-through', opacity: '0.7' },
    {
      tag: tags.monospace,
      fontFamily: 'var(--font-mono)',
      fontSize: '0.9em',
      color: isForest ? '#8ab8a3' : isDark ? '#d6d2c8' : '#373734',
    },
    {
      tag: tags.link,
      color: isDark ? '#d97757' : '#c86445',
      textDecoration: 'underline',
    },
    { tag: tags.url, color: isForest ? '#7e8b85' : isDark ? '#9b978e' : '#6b6860' },
    {
      tag: tags.quote,
      color: isForest ? '#7e8b85' : isDark ? '#9b978e' : '#6b6860',
      fontStyle: 'italic',
    },
    { tag: tags.meta, color: isForest ? '#6e7d76' : isDark ? '#6b6860' : '#8a867e' },
    { tag: tags.keyword, color: isDark ? '#d97757' : '#c86445' },
    { tag: tags.string, color: isForest ? '#8ab8a3' : isDark ? '#74c69d' : '#2d6a4f' },
    { tag: tags.number, color: isDark ? '#e6a87c' : '#b45309' },
    { tag: tags.comment, color: isForest ? '#6e7d76' : isDark ? '#6b6860' : '#8a867e' },
  ]);
}

const wikiLinkDecorator = new MatchDecorator({
  regexp: /\[\[[^[\]\n]+\]\]/g,
  decoration: Decoration.mark({ class: 'cm-nexus-wikilink' }),
});

const tagDecorator = new MatchDecorator({
  regexp: /(?:^|[\s(])#[a-zA-Z][a-zA-Z0-9_/-]*/g,
  decoration: Decoration.mark({ class: 'cm-nexus-tag' }),
});

const wikiLinkPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = wikiLinkDecorator.createDeco(view);
    }

    update(update: ViewUpdate) {
      this.decorations = wikiLinkDecorator.updateDeco(update, this.decorations);
    }
  },
  {
    decorations: (v) => v.decorations,
  },
);

const tagPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = tagDecorator.createDeco(view);
    }

    update(update: ViewUpdate) {
      this.decorations = tagDecorator.updateDeco(update, this.decorations);
    }
  },
  {
    decorations: (v) => v.decorations,
  },
);

class ExcalidrawBlockWidget extends WidgetType {
  constructor(
    readonly rawJson: string,
    readonly from: number,
    readonly to: number,
    readonly isDark: boolean,
    readonly onEdit: (request: DiagramEditRequest) => void,
  ) {
    super();
  }

  override eq(other: ExcalidrawBlockWidget): boolean {
    return (
      other.rawJson === this.rawJson &&
      other.from === this.from &&
      other.to === this.to &&
      other.isDark === this.isDark
    );
  }

  override ignoreEvent(): boolean {
    return true;
  }

  override toDOM(): HTMLElement {
    const elementCount = getCanvasElementCount(this.rawJson);

    const card = document.createElement('div');
    card.setAttribute('data-testid', 'inline-diagram-block');
    card.className =
      'my-3 overflow-hidden rounded-lg border border-border bg-card/70 [.dark_&]:bg-[#141414] select-none';

    const header = document.createElement('div');
    header.className =
      'flex items-center justify-between border-b border-border bg-muted/30 px-3 py-1.5';

    const left = document.createElement('div');
    left.className = 'flex items-center gap-2 text-xs text-muted-foreground';

    const badge = document.createElement('span');
    badge.className = 'font-medium text-foreground';
    badge.textContent = 'Diagram';

    const countSpan = document.createElement('span');
    countSpan.className = 'font-mono text-[10px] text-muted-foreground';
    countSpan.textContent = `${elementCount} ${
      elementCount === 1 ? 'element' : 'elements'
    }`;

    left.append(badge, countSpan);

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.textContent = 'Edit Diagram';
    editBtn.className =
      'inline-flex items-center rounded border border-border bg-background/80 px-2 py-0.5 text-xs font-medium text-foreground transition-colors hover:bg-accent cursor-pointer';
    editBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.onEdit({
        from: this.from,
        to: this.to,
        rawJson: this.rawJson,
      });
    });

    header.append(left, editBtn);

    const body = document.createElement('div');
    body.className =
      'flex min-h-[120px] items-center justify-center p-3';

    if (elementCount === 0) {
      const emptyBtn = document.createElement('button');
      emptyBtn.type = 'button';
      emptyBtn.className =
        'flex w-full items-center justify-center rounded-md border border-dashed border-border/80 py-8 text-xs text-muted-foreground transition-colors hover:border-border hover:text-foreground cursor-pointer';
      emptyBtn.textContent =
        'Empty diagram — click Edit Diagram to draw blocks, arrows, or sketches';
      emptyBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.onEdit({
          from: this.from,
          to: this.to,
          rawJson: this.rawJson,
        });
      });
      body.appendChild(emptyBtn);
    } else {
      const placeholder = document.createElement('span');
      placeholder.className = 'py-8 text-xs text-muted-foreground';
      placeholder.textContent = 'Rendering diagram preview…';
      body.appendChild(placeholder);

      void renderExcalidrawSvg(this.rawJson, this.isDark)
        .then((svgMarkup) => {
          if (!body.isConnected) return;
          body.innerHTML = '';
          if (svgMarkup) {
            const img = document.createElement('img');
            const url = URL.createObjectURL(
              new Blob([svgMarkup], { type: 'image/svg+xml' }),
            );
            img.src = url;
            img.alt = 'Diagram preview';
            img.dataset.diagramBlobUrl = url;
            img.className = 'max-h-[340px] max-w-full object-contain';
            const svgWrap = document.createElement('div');
            svgWrap.className =
              'flex max-h-[340px] w-full items-center justify-center overflow-hidden';
            svgWrap.appendChild(img);
            body.appendChild(svgWrap);
          }
        })
        .catch(() => {
          if (!body.isConnected) return;
          body.innerHTML = '';
          const fallback = document.createElement('span');
          fallback.className = 'py-8 text-xs text-muted-foreground';
          fallback.textContent =
            'Unable to render diagram preview. Click Edit Diagram to inspect.';
          body.appendChild(fallback);
        });
    }

    card.append(header, body);
    return card;
  }

  override destroy(dom: HTMLElement): void {
    const img = dom.querySelector<HTMLImageElement>('img[data-diagram-blob-url]');
    const url = img?.dataset.diagramBlobUrl;
    if (url) {
      URL.revokeObjectURL(url);
    }
  }
}

function createExcalidrawField(
  isDark: boolean,
  onEdit: (request: DiagramEditRequest) => void,
) {
  const buildDecorations = (docText: string): DecorationSet => {
    const blocks = findExcalidrawBlocks(docText);
    const ranges = blocks.map((block) =>
      Decoration.replace({
        widget: new ExcalidrawBlockWidget(
          block.rawJson,
          block.from,
          block.to,
          isDark,
          onEdit,
        ),
        block: true,
      }).range(block.from, block.to),
    );
    return Decoration.set(ranges, true);
  };

  return StateField.define<DecorationSet>({
    create(state) {
      return buildDecorations(state.doc.toString());
    },
    update(deco, tr) {
      if (!tr.docChanged) return deco;
      return buildDecorations(tr.newDoc.toString());
    },
    provide(field) {
      return EditorView.decorations.from(field);
    },
  });
}

function wrapSelection(
  view: EditorView,
  before: string,
  after: string,
  placeholderText: string,
): boolean {
  const { from, to } = view.state.selection.main;
  const edit = computeToggleWrap(
    view.state.doc.toString(),
    from,
    to,
    before,
    after,
    placeholderText,
  );

  view.dispatch({
    changes: { from: edit.from, to: edit.to, insert: edit.insert },
    selection: {
      anchor: edit.selectionStart,
      head: edit.selectionEnd,
    },
    annotations: immediateHistory.of(true),
  });
  view.focus();
  return true;
}

function applyFormatToView(view: EditorView, action: FormatAction): void {
  switch (action) {
    case 'heading':
      prefixSelectedLines(view, '## ');
      break;
    case 'bold':
      wrapSelection(view, '**', '**', 'bold text');
      break;
    case 'italic':
      wrapSelection(view, '*', '*', 'italic text');
      break;
    case 'strikethrough':
      wrapSelection(view, '~~', '~~', 'strikethrough');
      break;
    case 'inline-math':
      wrapSelection(view, '$', '$', 'x^2');
      break;
    case 'ul':
      prefixSelectedLines(view, '- ');
      break;
    case 'ol':
      prefixSelectedLines(view, '1. ');
      break;
    case 'checklist':
      prefixSelectedLines(view, '- [ ] ');
      break;
    case 'quote':
      prefixSelectedLines(view, '> ');
      break;
    case 'code':
      wrapSelection(view, '`', '`', 'code');
      break;
    case 'codeblock':
      wrapSelection(view, '```ts\n', '\n```', '// code');
      break;
    case 'link':
      wrapSelection(view, '[', '](url)', 'link text');
      break;
    case 'table': {
      const { from, to } = view.state.selection.main;
      const tableSnippet =
        '| Column 1 | Column 2 |\n| --- | --- |\n| Value 1 | Value 2 |\n';
      view.dispatch({
        changes: { from, to, insert: tableSnippet },
        selection: { anchor: from + tableSnippet.length },
        annotations: immediateHistory.of(true),
      });
      view.focus();
      break;
    }
    case 'math':
      wrapSelection(view, '$$\n', '\n$$', 'E = mc^2');
      break;
    case 'diagram': {
      const { from, to } = view.state.selection.main;
      const prefix =
        from > 0 && view.state.sliceDoc(from - 1, from) !== '\n'
          ? '\n\n'
          : from > 0
            ? '\n'
            : '';
      const snippet = `${prefix}${createInlineDiagramMarkdown()}\n`;
      view.dispatch({
        changes: { from, to, insert: snippet },
        selection: { anchor: from + snippet.length },
        annotations: immediateHistory.of(true),
      });
      view.focus();
      break;
    }
  }
}

function prefixSelectedLines(view: EditorView, prefix: string): boolean {
  const { from, to } = view.state.selection.main;
  const startLine = view.state.doc.lineAt(from);
  const endLine = view.state.doc.lineAt(to);
  const changes: Array<{ from: number; to: number; insert: string }> = [];

  for (let lineNum = startLine.number; lineNum <= endLine.number; lineNum += 1) {
    const line = view.state.doc.line(lineNum);
    changes.push({ from: line.from, to: line.from, insert: prefix });
  }

  view.dispatch({ changes, annotations: immediateHistory.of(true) });
  view.focus();
  return true;
}

/**
 * CodeMirror 6 Markdown editor configured for Obsidian-style `[[` wiki-link
 * autocomplete, fenced language highlighting, and Nexus light/dark themes.
 */
export const MarkdownEditor = forwardRef<
  MarkdownEditorHandle,
  MarkdownEditorProps
>(function MarkdownEditor(
  {
    noteId,
    positionKey = `${noteId}:left`,
    value,
    notes,
    folders,
    onChange,
    onTogglePreview,
    onEditDiagram,
    onCreateTaskFromSelection,
    onPasteImage,
    onHistoryChange,
    searchJump,
  },
  ref,
) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const searchDecorations = useRef(new Compartment());
  const flashing = useNoteSearchFlash(searchJump);
  const themeCompartmentRef = useRef(new Compartment());
  const highlightCompartmentRef = useRef(new Compartment());
  const diagramCompartmentRef = useRef(new Compartment());
  const [contextMenu, setContextMenu] = useState<EditorContextMenuState | null>(
    null,
  );

  const { resolvedTheme } = useTheme();
  const onChangeRef = useRef(onChange);
  const onTogglePreviewRef = useRef(onTogglePreview);
  const onEditDiagramRef = useRef(onEditDiagram);
  const onHistoryChangeRef = useRef(onHistoryChange);
  const onPasteImageRef = useRef(onPasteImage);
  const notesRef = useRef(notes);
  const foldersRef = useRef(folders);
  const lastEmittedRef = useRef(value);
  const activeNoteIdRef = useRef(noteId);

  onChangeRef.current = onChange;
  onTogglePreviewRef.current = onTogglePreview;
  onEditDiagramRef.current = onEditDiagram;
  onHistoryChangeRef.current = onHistoryChange;
  onPasteImageRef.current = onPasteImage;
  notesRef.current = notes;
  foldersRef.current = folders;

  const {
    canUndo,
    canRedo,
    recordChange,
    undo,
    redo,
    syncExternal,
  } = useNoteHistory({
    noteId,
    initialContent: value,
  });

  const historyApiRef = useRef({ recordChange, undo, redo, syncExternal });
  historyApiRef.current = { recordChange, undo, redo, syncExternal };

  useEffect(() => {
    onHistoryChangeRef.current?.({ canUndo, canRedo });
  }, [canUndo, canRedo, noteId]);

  const applySnapshotToView = (
    snap: { content: string; selectionStart: number; selectionEnd: number } | null,
  ): boolean => {
    if (!snap) return false;
    const view = viewRef.current;
    if (!view) return false;
    const docLen = snap.content.length;
    const selFrom = Math.max(0, Math.min(snap.selectionStart, docLen));
    const selTo = Math.max(0, Math.min(snap.selectionEnd, docLen));
    lastEmittedRef.current = snap.content;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: snap.content },
      selection: EditorSelection.range(selFrom, selTo),
      scrollIntoView: true,
      annotations: programmaticSync.of(true),
    });
    onChangeRef.current(snap.content);
    view.focus();
    return true;
  };

  const performUndoRef = useRef<() => boolean>(() => true);
  const performRedoRef = useRef<() => boolean>(() => true);
  performUndoRef.current = () => {
    applySnapshotToView(historyApiRef.current.undo());
    return true;
  };
  performRedoRef.current = () => {
    applySnapshotToView(historyApiRef.current.redo());
    return true;
  };

  const invokeEditDiagram = useRef((request: DiagramEditRequest) => {
    onEditDiagramRef.current?.(request);
  });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const wikiLinkCompletionSource = (
      context: CompletionContext,
    ): CompletionResult | null => {
      const match = context.matchBefore(/\[\[[^[\]\n]*$/);
      if (!match) return null;

      const typed = match.text.slice(2).trim().toLowerCase();
      const allNotes = notesRef.current;
      const folderPathMap = buildFolderPathMap(foldersRef.current);

      // Count title frequencies for duplicate title disambiguation
      const titleCounts = new Map<string, number>();
      for (const n of allNotes) {
        const key = n.title.trim().toLowerCase();
        titleCounts.set(key, (titleCounts.get(key) ?? 0) + 1);
      }

      const afterCursor = context.state.sliceDoc(
        context.pos,
        context.pos + 2,
      );
      const closingSuffix = afterCursor === ']]' ? '' : ']]';

      const options: Completion[] = allNotes
        .filter((candidate) => candidate.id !== activeNoteIdRef.current)
        .filter((candidate) => {
          if (!typed) return true;
          const folderPath = candidate.folderId
            ? folderPathMap.get(candidate.folderId) ?? ''
            : '';
          const qualified = folderPath
            ? `${folderPath}/${candidate.title}`.toLowerCase()
            : candidate.title.toLowerCase();
          return (
            candidate.title.toLowerCase().includes(typed) ||
            qualified.includes(typed)
          );
        })
        .map((candidate) => {
          const folderPath = candidate.folderId
            ? folderPathMap.get(candidate.folderId) ?? ''
            : '';
          const isDuplicate =
            (titleCounts.get(candidate.title.trim().toLowerCase()) ?? 0) > 1;
          const targetInsert =
            isDuplicate && folderPath
              ? `${folderPath}/${candidate.title}`
              : candidate.title;

          return {
            label: candidate.title,
            detail: folderPath || 'Root',
            type: 'text',
            apply: (view, _completion, from, to) => {
              const insert = `[[${targetInsert}${closingSuffix}`;
              view.dispatch({
                changes: { from, to, insert },
                selection: { anchor: from + insert.length },
              });
            },
          };
        });

      return {
        from: match.from,
        options,
        filter: false,
      };
    };

    const startState = EditorState.create({
      doc: value,
      extensions: [
        searchDecorations.current.of([]),
        EditorView.lineWrapping,
        cmPlaceholder('Start writing in Markdown… Type [[ to link a note or #tag to organize.'),
        markdown({
          base: markdownLanguage,
          codeLanguages: languages,
        }),
        wikiLinkPlugin,
        tagPlugin,
        diagramCompartmentRef.current.of(
          createExcalidrawField(
            resolvedTheme !== 'light',
            invokeEditDiagram.current,
          ),
        ),
        autocompletion({
          override: [wikiLinkCompletionSource],
          activateOnTyping: true,
        }),
        themeCompartmentRef.current.of(buildEditorTheme(resolvedTheme)),
        highlightCompartmentRef.current.of(
          syntaxHighlighting(buildHighlightStyle(resolvedTheme)),
        ),
        EditorView.inputHandler.of((view, from, to, text) => {
          if (view.state.selection.ranges.length !== 1) return false;
          const edit = computeMarkdownDelimiterInput(
            view.state.doc.toString(),
            from,
            to,
            text,
          );
          if (!edit) return false;
          view.dispatch({
            changes: { from: edit.from, to: edit.to, insert: edit.insert },
            selection: EditorSelection.range(
              edit.selectionStart,
              edit.selectionEnd,
            ),
            userEvent: 'input.type',
          });
          return true;
        }),
        keymap.of([
          {
            key: 'Mod-z',
            run: () => performUndoRef.current(),
            preventDefault: true,
          },
          {
            key: 'Mod-y',
            run: () => performRedoRef.current(),
            preventDefault: true,
          },
          {
            key: 'Mod-Shift-z',
            run: () => performRedoRef.current(),
            preventDefault: true,
          },
          {
            key: 'Backspace',
            run: (view) => {
              if (view.state.selection.ranges.length !== 1) return false;
              const main = view.state.selection.main;
              if (!main.empty) return false;
              const edit = computeMarkdownDelimiterBackspace(
                view.state.doc.toString(),
                main.from,
                main.to,
              );
              if (!edit) return false;
              view.dispatch({
                changes: { from: edit.from, to: edit.to, insert: edit.insert },
                selection: EditorSelection.cursor(edit.selectionStart),
                userEvent: 'delete.backward',
              });
              return true;
            },
          },
          {
            key: 'Mod-b',
            run: (view) => wrapSelection(view, '**', '**', 'bold text'),
          },
          {
            key: 'Mod-i',
            run: (view) => wrapSelection(view, '*', '*', 'italic text'),
          },
          {
            key: 'Mod-e',
            run: () => {
              onTogglePreviewRef.current();
              return true;
            },
          },
          indentWithTab,
          ...defaultKeymap,
        ]),
        EditorView.domEventHandlers({
          paste: (event) => {
            const handler = onPasteImageRef.current;
            if (!handler) return false;
            const items = event.clipboardData?.items;
            if (!items) return false;
            for (const item of Array.from(items)) {
              if (item.kind === 'file' && item.type.startsWith('image/')) {
                const file = item.getAsFile();
                if (file) {
                  event.preventDefault();
                  void handler(file);
                  return true;
                }
              }
            }
            return false;
          },
        }),
        EditorView.updateListener.of((update) => {
          if (update.selectionSet || update.docChanged) {
            const { from, to } = update.state.selection.main;
            saveEditorSelection(positionKey, from, to);
          }
          if (
            update.docChanged &&
            !update.transactions.some((tr) => tr.annotation(programmaticSync))
          ) {
            const nextDoc = update.state.doc.toString();
            const prevMain = update.startState.selection.main;
            const nextMain = update.state.selection.main;
            const isImmediate = update.transactions.some(
              (tr) =>
                Boolean(tr.annotation(immediateHistory)) ||
                tr.isUserEvent('input.paste') ||
                tr.isUserEvent('delete.cut'),
            );
            historyApiRef.current.recordChange(
              {
                content: nextDoc,
                selectionStart: nextMain.from,
                selectionEnd: nextMain.to,
              },
              {
                immediate: isImmediate,
                prevSelection: { start: prevMain.from, end: prevMain.to },
              },
            );
            lastEmittedRef.current = nextDoc;
            onChangeRef.current(nextDoc);
          }
        }),
      ],
    });

    const view = new EditorView({
      state: startState,
      parent: host,
    });
    viewRef.current = view;
    const { start, end } = readEditorSelection(positionKey);
    view.dispatch({
      selection: {
        anchor: Math.min(start, view.state.doc.length),
        head: Math.min(end, view.state.doc.length),
      },
    });

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Mount once; updates are dispatched via dedicated effects below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Reconfigure CodeMirror theme dynamically on dark/light switch
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: [
        themeCompartmentRef.current.reconfigure(buildEditorTheme(resolvedTheme)),
        highlightCompartmentRef.current.reconfigure(
          syntaxHighlighting(buildHighlightStyle(resolvedTheme)),
        ),
        diagramCompartmentRef.current.reconfigure(
          createExcalidrawField(
            resolvedTheme !== 'light',
            invokeEditDiagram.current,
          ),
        ),
      ],
    });
  }, [resolvedTheme]);

  // Synchronize external note switching or programmatic document updates
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;

    const noteChanged = activeNoteIdRef.current !== noteId;
    activeNoteIdRef.current = noteId;

    const currentDoc = view.state.doc.toString();
    if (noteChanged || (value !== lastEmittedRef.current && value !== currentDoc)) {
      if (!noteChanged) {
        historyApiRef.current.syncExternal(value);
      }
      lastEmittedRef.current = value;
      view.dispatch({
        changes: { from: 0, to: currentDoc.length, insert: value },
        annotations: programmaticSync.of(true),
        selection: {
          anchor: noteChanged ? 0 : Math.min(view.state.selection.main.anchor, value.length),
          head: noteChanged ? 0 : Math.min(view.state.selection.main.head, value.length),
        },
      });
    }
  }, [noteId, value]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view || !searchJump) return;
    const matches = findNoteMatches(view.state.doc.toString(), searchJump.term);
    searchJump.reportMatches(matches.length);
    const match = matches[searchJump.index] ?? matches[0];
    if (!flashing || !match) return;
    const { from, to } = match;
    const decoration = Decoration.mark({ class: 'nexus-search-flash nexus-search-active' });
    view.dispatch({
      effects: [
        searchDecorations.current.reconfigure(EditorView.decorations.of(Decoration.set([decoration.range(from, to)]))),
        EditorView.scrollIntoView(from, { y: 'center' }),
      ],
    });
    return () => {
      if (viewRef.current === view) view.dispatch({ effects: searchDecorations.current.reconfigure([]) });
    };
  }, [flashing, searchJump, value]);

  useImperativeHandle(
    ref,
    () => ({
      applyFormat: (action) => {
        const view = viewRef.current;
        if (!view) return;
        applyFormatToView(view, action);
      },
      applyTextColor: (color) => {
        const view = viewRef.current;
        if (!view) return;
        const { from, to } = view.state.selection.main;
        const edit = computeColorWrap(
          view.state.doc.toString(),
          from,
          to,
          'color',
          color,
        );
        view.dispatch({
          changes: { from: edit.from, to: edit.to, insert: edit.insert },
          selection: { anchor: edit.selectionStart, head: edit.selectionEnd },
          annotations: immediateHistory.of(true),
        });
        view.focus();
      },
      applyHighlight: (backgroundColor, textColor = '#1e1e1e') => {
        const view = viewRef.current;
        if (!view) return;
        const { from, to } = view.state.selection.main;
        const edit = computeColorWrap(
          view.state.doc.toString(),
          from,
          to,
          'highlight',
          backgroundColor,
          textColor,
        );
        view.dispatch({
          changes: { from: edit.from, to: edit.to, insert: edit.insert },
          selection: { anchor: edit.selectionStart, head: edit.selectionEnd },
          annotations: immediateHistory.of(true),
        });
        view.focus();
      },
      clearColorFormatting: (kind) => {
        const view = viewRef.current;
        if (!view) return;
        const { from, to } = view.state.selection.main;
        const edit = computeStripColorTag(
          view.state.doc.toString(),
          from,
          to,
          kind,
        );
        if (edit) {
          view.dispatch({
            changes: { from: edit.from, to: edit.to, insert: edit.insert },
            selection: { anchor: edit.selectionStart, head: edit.selectionEnd },
            annotations: immediateHistory.of(true),
          });
        }
        view.focus();
      },
      insertText: (text) => {
        const view = viewRef.current;
        if (!view) return;
        const { from, to } = view.state.selection.main;
        view.dispatch({
          changes: { from, to, insert: text },
          selection: { anchor: from + text.length },
          annotations: immediateHistory.of(true),
        });
        view.focus();
      },
      replaceRange: (from, to, text) => {
        const view = viewRef.current;
        if (!view) return;
        const docLen = view.state.doc.length;
        const safeFrom = Math.max(0, Math.min(from, docLen));
        const safeTo = Math.max(safeFrom, Math.min(to, docLen));
        view.dispatch({
          changes: { from: safeFrom, to: safeTo, insert: text },
          annotations: immediateHistory.of(true),
        });
      },
      undo: () => {
        performUndoRef.current();
      },
      redo: () => {
        performRedoRef.current();
      },
      focus: () => {
        viewRef.current?.focus();
      },
    }),
    [],
  );

  const handleContextCut = async () => {
    const view = viewRef.current;
    if (!view) return;
    const { from, to } = view.state.selection.main;
    if (from === to) return;
    const selected = view.state.sliceDoc(from, to);
    try {
      await navigator.clipboard.writeText(selected);
    } catch {
      // Clipboard API may be unavailable in restricted contexts.
    }
    view.dispatch({
      changes: { from, to, insert: '' },
      selection: { anchor: from },
      annotations: immediateHistory.of(true),
    });
  };

  const handleContextCopy = async () => {
    const view = viewRef.current;
    if (!view) return;
    const { from, to } = view.state.selection.main;
    if (from === to) return;
    try {
      await navigator.clipboard.writeText(view.state.sliceDoc(from, to));
    } catch {
      // Clipboard API may be unavailable in restricted contexts.
    }
  };

  const handleContextPaste = async () => {
    const view = viewRef.current;
    if (!view) return;
    try {
      const clip = await navigator.clipboard.readText();
      const { from, to } = view.state.selection.main;
      view.dispatch({
        changes: { from, to, insert: clip },
        selection: { anchor: from + clip.length },
        annotations: immediateHistory.of(true),
      });
    } catch {
      // Clipboard read may be unavailable in restricted contexts.
    }
  };

  const handleContextSelectAll = () => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      selection: { anchor: 0, head: view.state.doc.length },
    });
  };

  return (
    <>
      <div
        ref={hostRef}
        aria-label="Markdown editor"
        onContextMenu={(e) => {
          const view = viewRef.current;
          if (!view) return;
          e.preventDefault();
          e.stopPropagation();
          const { from, to } = view.state.selection.main;
          setContextMenu({
            x: e.clientX,
            y: e.clientY,
            hasSelection: from !== to,
            selectedText: from !== to ? view.state.sliceDoc(from, to) : '',
          });
        }}
        className="min-h-[420px] w-full flex-1"
      />

      <EditorContextMenu
        menu={contextMenu}
        mode="markdown"
        onClose={() => setContextMenu(null)}
        onRestoreFocus={() => viewRef.current?.focus()}
        onFormatMarkdown={(action) => {
          const view = viewRef.current;
          if (view) {
            applyFormatToView(view, action);
          }
        }}
        onCut={handleContextCut}
        onCopy={handleContextCopy}
        onPaste={handleContextPaste}
        onSelectAll={handleContextSelectAll}
        onCreateTaskFromSelection={onCreateTaskFromSelection}
      />
    </>
  );
});
