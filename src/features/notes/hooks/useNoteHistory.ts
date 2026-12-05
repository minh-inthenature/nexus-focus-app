import { useCallback, useEffect, useRef, useState } from 'react';

export interface NoteHistorySnapshot {
  readonly content: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
}

export interface RecordHistoryOptions {
  readonly immediate?: boolean;
  readonly prevSelection?: {
    readonly start: number;
    readonly end: number;
  };
}

export interface NoteHistoryFlags {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
}

export interface CreateNoteHistoryManagerOptions {
  readonly noteId: string;
  readonly initialContent: string;
  readonly maxHistory?: number;
  readonly debounceMs?: number;
  readonly onStateChange?: (flags: NoteHistoryFlags) => void;
}

export interface NoteHistoryManager {
  readonly getNoteId: () => string;
  readonly getFlags: () => NoteHistoryFlags;
  readonly reset: (nextNoteId: string, initialContent: string) => void;
  readonly recordChange: (
    next: NoteHistorySnapshot,
    options?: RecordHistoryOptions,
  ) => void;
  readonly undo: () => NoteHistorySnapshot | null;
  readonly redo: () => NoteHistorySnapshot | null;
  readonly syncExternal: (content: string) => void;
  readonly dispose: () => void;
}

export interface UseNoteHistoryOptions {
  readonly noteId: string;
  readonly initialContent: string;
  readonly maxHistory?: number;
  readonly debounceMs?: number;
}

export interface NoteHistoryControls {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly recordChange: (
    next: NoteHistorySnapshot,
    options?: RecordHistoryOptions,
  ) => void;
  readonly undo: () => NoteHistorySnapshot | null;
  readonly redo: () => NoteHistorySnapshot | null;
  readonly syncExternal: (content: string) => void;
}

const DEFAULT_MAX_HISTORY = 100;
const DEFAULT_DEBOUNCE_MS = 400;

interface InternalHistoryState {
  noteId: string;
  past: NoteHistorySnapshot[];
  present: NoteHistorySnapshot;
  future: NoteHistorySnapshot[];
  burstMode: 'none' | 'insert' | 'delete';
}

function clampStack(
  stack: NoteHistorySnapshot[],
  maxHistory: number,
): NoteHistorySnapshot[] {
  if (stack.length <= maxHistory) return stack;
  return stack.slice(stack.length - maxHistory);
}

function detectWordOrLineBreakChar(
  prevContent: string,
  nextContent: string,
  nextCursor: number,
): boolean {
  if (nextContent.length !== prevContent.length + 1) return false;
  const idx = Math.max(0, Math.min(nextCursor - 1, nextContent.length - 1));
  const inserted = nextContent[idx];
  if (
    inserted === ' ' ||
    inserted === '\n' ||
    inserted === '\r' ||
    inserted === '\t'
  ) {
    return true;
  }
  let prefix = 0;
  while (
    prefix < prevContent.length &&
    prevContent[prefix] === nextContent[prefix]
  ) {
    prefix += 1;
  }
  const diffChar = nextContent[prefix];
  return (
    diffChar === ' ' ||
    diffChar === '\n' ||
    diffChar === '\r' ||
    diffChar === '\t'
  );
}

/**
 * Pure per-note undo/redo manager storing `{ content, selectionStart, selectionEnd }`.
 * Groups rapid continuous typing within `debounceMs` (~400ms), breaks immediately on
 * spaces, newlines, pastes, or explicit programmatic/toolbar actions, caps stacks at 100,
 * and isolates history cleanly across note switches.
 */
export function createNoteHistoryManager({
  noteId,
  initialContent,
  maxHistory = DEFAULT_MAX_HISTORY,
  debounceMs = DEFAULT_DEBOUNCE_MS,
  onStateChange,
}: CreateNoteHistoryManagerOptions): NoteHistoryManager {
  let state: InternalHistoryState = {
    noteId,
    past: [],
    present: {
      content: initialContent,
      selectionStart: 0,
      selectionEnd: 0,
    },
    future: [],
    burstMode: 'none',
  };

  let burstTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
  let lastFlags: NoteHistoryFlags = { canUndo: false, canRedo: false };

  const clearBurstTimer = () => {
    if (burstTimer !== null) {
      globalThis.clearTimeout(burstTimer);
      burstTimer = null;
    }
  };

  const emitFlagsIfChanged = () => {
    const canUndo = state.past.length > 0;
    const canRedo = state.future.length > 0;
    if (canUndo !== lastFlags.canUndo || canRedo !== lastFlags.canRedo) {
      lastFlags = { canUndo, canRedo };
      onStateChange?.(lastFlags);
    }
  };

  const reset = (nextNoteId: string, nextInitialContent: string) => {
    clearBurstTimer();
    state = {
      noteId: nextNoteId,
      past: [],
      present: {
        content: nextInitialContent,
        selectionStart: 0,
        selectionEnd: 0,
      },
      future: [],
      burstMode: 'none',
    };
    emitFlagsIfChanged();
  };

  const recordChange = (
    next: NoteHistorySnapshot,
    options?: RecordHistoryOptions,
  ) => {
    const prev = state.present;
    if (next.content === prev.content) {
      state.present = next;
      return;
    }

    const deltaLen = next.content.length - prev.content.length;
    const nextDirection: 'insert' | 'delete' =
      deltaLen >= 0 ? 'insert' : 'delete';
    const isMultiCharOrPaste = Math.abs(deltaLen) > 1;
    const isBoundaryChar = detectWordOrLineBreakChar(
      prev.content,
      next.content,
      next.selectionEnd,
    );

    const shouldBreakImmediately =
      Boolean(options?.immediate) ||
      state.burstMode === 'none' ||
      state.burstMode !== nextDirection ||
      isMultiCharOrPaste ||
      isBoundaryChar;

    if (shouldBreakImmediately) {
      const snapshotToPush: NoteHistorySnapshot = options?.prevSelection
        ? {
            content: prev.content,
            selectionStart: Math.max(
              0,
              Math.min(options.prevSelection.start, prev.content.length),
            ),
            selectionEnd: Math.max(
              0,
              Math.min(options.prevSelection.end, prev.content.length),
            ),
          }
        : prev;

      state.past = clampStack([...state.past, snapshotToPush], maxHistory);
      state.present = next;
      state.future = [];
    } else {
      state.present = next;
      state.future = [];
    }

    clearBurstTimer();

    if (options?.immediate || isMultiCharOrPaste || isBoundaryChar) {
      state.burstMode = 'none';
    } else {
      state.burstMode = nextDirection;
      burstTimer = globalThis.setTimeout(() => {
        burstTimer = null;
        state.burstMode = 'none';
      }, debounceMs);
    }

    emitFlagsIfChanged();
  };

  const undo = (): NoteHistorySnapshot | null => {
    clearBurstTimer();
    state.burstMode = 'none';
    if (state.past.length === 0) return null;

    const target = state.past[state.past.length - 1];
    if (!target) return null;

    state.past = state.past.slice(0, -1);
    state.future = clampStack([...state.future, state.present], maxHistory);
    state.present = target;
    emitFlagsIfChanged();
    return target;
  };

  const redo = (): NoteHistorySnapshot | null => {
    clearBurstTimer();
    state.burstMode = 'none';
    if (state.future.length === 0) return null;

    const target = state.future[state.future.length - 1];
    if (!target) return null;

    state.future = state.future.slice(0, -1);
    state.past = clampStack([...state.past, state.present], maxHistory);
    state.present = target;
    emitFlagsIfChanged();
    return target;
  };

  const syncExternal = (content: string) => {
    if (state.present.content === content) return;
    const len = content.length;
    state.present = {
      content,
      selectionStart: Math.min(state.present.selectionStart, len),
      selectionEnd: Math.min(state.present.selectionEnd, len),
    };
  };

  return {
    getNoteId: () => state.noteId,
    getFlags: () => lastFlags,
    reset,
    recordChange,
    undo,
    redo,
    syncExternal,
    dispose: clearBurstTimer,
  };
}

/**
 * React hook wrapping `createNoteHistoryManager` with automatic per-note
 * reset isolation and reactive `canUndo` / `canRedo` toolbar flags.
 */
export function useNoteHistory({
  noteId,
  initialContent,
  maxHistory = DEFAULT_MAX_HISTORY,
  debounceMs = DEFAULT_DEBOUNCE_MS,
}: UseNoteHistoryOptions): NoteHistoryControls {
  const [flags, setFlags] = useState<NoteHistoryFlags>({
    canUndo: false,
    canRedo: false,
  });

  const onStateChangeRef = useRef((next: NoteHistoryFlags) => {
    setFlags((prev) =>
      prev.canUndo === next.canUndo && prev.canRedo === next.canRedo ? prev : next,
    );
  });

  const managerRef = useRef<NoteHistoryManager | null>(null);
  if (!managerRef.current) {
    managerRef.current = createNoteHistoryManager({
      noteId,
      initialContent,
      maxHistory,
      debounceMs,
      onStateChange: (next) => onStateChangeRef.current(next),
    });
  }

  // Isolate and reset history synchronously on note switch without calling setState during render
  const noteSwitched = managerRef.current.getNoteId() !== noteId;
  if (noteSwitched) {
    managerRef.current.reset(noteId, initialContent);
  }

  useEffect(() => {
    setFlags({ canUndo: false, canRedo: false });
  }, [noteId]);

  useEffect(() => {
    return () => {
      managerRef.current?.dispose();
    };
  }, []);

  const recordChange = useCallback(
    (next: NoteHistorySnapshot, options?: RecordHistoryOptions) => {
      managerRef.current?.recordChange(next, options);
    },
    [],
  );

  const undo = useCallback((): NoteHistorySnapshot | null => {
    return managerRef.current?.undo() ?? null;
  }, []);

  const redo = useCallback((): NoteHistorySnapshot | null => {
    return managerRef.current?.redo() ?? null;
  }, []);

  const syncExternal = useCallback((content: string) => {
    managerRef.current?.syncExternal(content);
  }, []);

  return {
    canUndo: noteSwitched ? false : flags.canUndo,
    canRedo: noteSwitched ? false : flags.canRedo,
    recordChange,
    undo,
    redo,
    syncExternal,
  };
}
