import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNoteHistoryManager } from '../hooks/useNoteHistory';

describe('createNoteHistoryManager', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('groups rapid typing within 400ms and breaks immediately on spaces, newlines, and paste', () => {
    const manager = createNoteHistoryManager({
      noteId: 'note-1',
      initialContent: '',
    });

    expect(manager.getFlags()).toEqual({ canUndo: false, canRedo: false });

    // Continuous typing "hi" coalesces into one undo step
    manager.recordChange({
      content: 'h',
      selectionStart: 1,
      selectionEnd: 1,
    });
    vi.advanceTimersByTime(100);
    manager.recordChange({
      content: 'hi',
      selectionStart: 2,
      selectionEnd: 2,
    });

    // Space immediately breaks snapshot
    vi.advanceTimersByTime(50);
    manager.recordChange({
      content: 'hi ',
      selectionStart: 3,
      selectionEnd: 3,
    });

    // Multi-char paste breaks immediately
    manager.recordChange({
      content: 'hi world',
      selectionStart: 8,
      selectionEnd: 8,
    });

    expect(manager.getFlags()).toEqual({ canUndo: true, canRedo: false });

    expect(manager.undo()).toEqual({
      content: 'hi ',
      selectionStart: 3,
      selectionEnd: 3,
    });
    expect(manager.undo()).toEqual({
      content: 'hi',
      selectionStart: 2,
      selectionEnd: 2,
    });
    expect(manager.undo()).toEqual({
      content: '',
      selectionStart: 0,
      selectionEnd: 0,
    });
    expect(manager.getFlags()).toEqual({ canUndo: false, canRedo: true });

    // Redo restores step-by-step including cursor selection
    expect(manager.redo()).toEqual({
      content: 'hi',
      selectionStart: 2,
      selectionEnd: 2,
    });
    expect(manager.redo()).toEqual({
      content: 'hi ',
      selectionStart: 3,
      selectionEnd: 3,
    });
    expect(manager.redo()).toEqual({
      content: 'hi world',
      selectionStart: 8,
      selectionEnd: 8,
    });
    expect(manager.getFlags()).toEqual({ canUndo: true, canRedo: false });
  });

  it('starts a fresh snapshot after 400ms debounce pause and on immediate toolbar edits', () => {
    const manager = createNoteHistoryManager({
      noteId: 'note-1',
      initialContent: 'alpha',
    });

    manager.recordChange(
      { content: 'alpha1', selectionStart: 6, selectionEnd: 6 },
      { prevSelection: { start: 5, end: 5 } },
    );

    vi.advanceTimersByTime(450);
    manager.recordChange({
      content: 'alpha12',
      selectionStart: 7,
      selectionEnd: 7,
    });

    // Toolbar formatting action records immediate snapshot
    manager.recordChange(
      { content: '**alpha12**', selectionStart: 2, selectionEnd: 9 },
      { immediate: true, prevSelection: { start: 0, end: 7 } },
    );

    expect(manager.undo()).toEqual({
      content: 'alpha12',
      selectionStart: 0,
      selectionEnd: 7,
    });
    expect(manager.undo()).toEqual({
      content: 'alpha1',
      selectionStart: 6,
      selectionEnd: 6,
    });
    expect(manager.undo()).toEqual({
      content: 'alpha',
      selectionStart: 5,
      selectionEnd: 5,
    });
  });

  it('caps history at 100 snapshots per note and resets cleanly when switching notes', () => {
    const manager = createNoteHistoryManager({
      noteId: 'note-a',
      initialContent: 'start',
    });

    for (let i = 1; i <= 120; i += 1) {
      manager.recordChange(
        { content: `v${i}`, selectionStart: 2, selectionEnd: 2 },
        { immediate: true },
      );
    }

    let undoCount = 0;
    while (manager.undo() !== null && undoCount < 150) {
      undoCount += 1;
    }
    expect(undoCount).toBe(100);

    // Switching notes clears both stacks cleanly
    manager.reset('note-b', 'fresh note');
    expect(manager.getFlags()).toEqual({ canUndo: false, canRedo: false });
    expect(manager.undo()).toBeNull();
    expect(manager.redo()).toBeNull();
  });
});
