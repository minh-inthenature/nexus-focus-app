import { useCallback, useEffect, useRef, useState } from 'react';
import { NOTE_CONTENT_CONFLICT } from '@/services/storage/notes.repository';
import type { NoteRecord } from '@/services';
import { useNotesStore, type SaveStatus } from '../stores/useNotesStore';

interface Draft {
  base: string;
  content: string;
  pending?: Promise<void>;
  error?: string;
}

// A resize can unmount one editor and mount another while a save is in flight.
const pendingDrafts = new Map<string, Draft>();

function readDraft(key: string, content: string): Draft {
  const pending = pendingDrafts.get(key);
  if (pending) return pending;
  try {
    const stored = sessionStorage.getItem(key);
    if (stored) {
      const draft = JSON.parse(stored);
      if (typeof draft.base === 'string' && typeof draft.content === 'string') {
        return { base: draft.base, content: draft.content };
      }
    }
  } catch {
    // The in-memory draft still works when browser storage is unavailable.
  }
  return { base: content, content };
}

function retainDraft(key: string, draft: Draft) {
  try {
    if (draft.content === draft.base && !draft.pending) {
      pendingDrafts.delete(key);
      sessionStorage.removeItem(key);
    } else {
      pendingDrafts.set(key, draft);
      sessionStorage.setItem(key, JSON.stringify({ base: draft.base, content: draft.content }));
    }
  } catch {
    // Keep the in-memory copy if the storage quota was exceeded.
  }
}

export function useNoteDraft(
  note: NoteRecord,
  _pane: 'left' | 'right',
  delay: number | null,
  field: 'content' | 'title' = 'content',
) {
  const key = `nexus:note-draft:${note.id}:${field}`;
  const saveNoteContent = useNotesStore((state) => state.saveNoteContent);
  const renameNote = useNotesStore((state) => state.renameNote);
  const savedValue = note[field];
  const [draft] = useState(() => readDraft(key, savedValue));
  const [content, setContent] = useState(draft.content);
  const [status, setStatus] = useState<SaveStatus>(draft.content === draft.base ? 'saved' : 'unsaved');
  const [error, setError] = useState<string | null>(draft.error ?? null);
  const timer = useRef<number | undefined>(undefined);

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    if (!draft.pending && draft.content !== draft.base && !draft.error) {
      const next = draft.content;
      if (field === 'title' && !next.trim()) {
        setStatus('unsaved');
        return;
      }
      pendingDrafts.set(key, draft);
      draft.pending = (async () => {
        try {
          const value = field === 'title' ? next.trim() : next;
          const saved = await (field === 'title' ? renameNote : saveNoteContent)(note.id, value, draft.base);
          draft.base = saved[field];
          if (draft.content === next && next !== draft.base) {
            draft.content = draft.base;
            setContent(draft.base);
          }
        } catch (cause) {
          draft.error = cause instanceof Error ? cause.message : 'Failed to save note.';
        } finally {
          draft.pending = undefined;
          retainDraft(key, draft);
        }
      })();
    }
    if (draft.pending) {
      setStatus('saving');
      await draft.pending;
    }
    setError(draft.error ?? null);
    setStatus(draft.error ? 'error' : draft.content === draft.base ? 'saved' : 'unsaved');
    if (delay !== null && !draft.error && draft.content !== draft.base) {
      await flush();
    }
  }, [delay, draft, field, key, note.id, renameNote, saveNoteContent]);

  useEffect(() => {
    if (draft.pending || draft.content !== draft.base) return;
    if (savedValue !== draft.base) {
      draft.base = savedValue;
      draft.content = savedValue;
      setContent(savedValue);
    }
  }, [draft, note.revision, savedValue, status]);

  useEffect(() => {
    // A restored draft may have been saved while the previous editor unmounted.
    if (delay !== null || draft.pending) void flush();
    const persist = () => retainDraft(key, draft);
    window.addEventListener('pagehide', persist);
    return () => {
      window.removeEventListener('pagehide', persist);
      persist();
      if (draft.content !== draft.base && !draft.error) {
        void flush();
      }
    };
  }, [delay, draft, flush, key]);

  const change = useCallback((next: string) => {
    draft.content = next;
    pendingDrafts.set(key, draft);
    setContent(next);
    setStatus(draft.error ? 'error' : 'unsaved');
    window.clearTimeout(timer.current);
    if (delay !== null) timer.current = window.setTimeout(() => void flush(), delay);
  }, [delay, draft, flush, key]);

  const reset = useCallback(() => {
    window.clearTimeout(timer.current);
    draft.error = undefined;
    draft.base = savedValue;
    draft.content = savedValue;
    retainDraft(key, draft);
    setContent(savedValue);
    setError(null);
    setStatus('saved');
  }, [draft, key, savedValue]);

  const keepDraft = () => {
    draft.base = savedValue;
    draft.error = undefined;
    void flush();
  };

  return {
    content, status, error, change, flush, reset, keepDraft,
    conflicted: error === NOTE_CONTENT_CONFLICT,
    retry: () => {
      draft.error = undefined;
      void flush();
    },
  };
}
