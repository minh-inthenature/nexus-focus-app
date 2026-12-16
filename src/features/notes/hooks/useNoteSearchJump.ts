import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';

const FLASH_DURATION = 2800;

export interface NoteSearchRequest {
  term: string;
  index: number;
  reportMatches: (count: number) => void;
}

export function useNoteSearchJump(enabled: boolean, surface: string) {
  const { key } = useLocation();
  const [params, setParams] = useSearchParams();
  const term = enabled ? params.get('q')?.trim() : undefined;
  const session = `${key}:${surface}`;
  const [selection, setSelection] = useState({ session, index: 0, count: 0 });
  const { index, count } = selection.session === session ? selection : { index: 0, count: 0 };

  const reportMatches = useCallback((nextCount: number) => {
    setSelection((current) => {
      const index = current.session === session && nextCount ? current.index % nextCount : 0;
      if (current.session === session && current.index === index && current.count === nextCount) return current;
      return { session, index, count: nextCount };
    });
  }, [session]);

  const request = useMemo(
    () => term ? { term, index, reportMatches } : undefined,
    [index, reportMatches, term],
  );

  return {
    request,
    index,
    count,
    move: (step: number) => {
      if (count > 1) setSelection({ session, index: (index + step + count) % count, count });
    },
    dismiss: () => {
      const nextParams = new URLSearchParams(params);
      nextParams.delete('q');
      setParams(nextParams, { replace: true, preventScrollReset: true });
    },
  };
}

export function useNoteSearchFlash(request?: NoteSearchRequest) {
  const [expired, setExpired] = useState<NoteSearchRequest>();
  const flashing = Boolean(request && expired !== request);

  useEffect(() => {
    if (!request || !flashing) return;
    const expire = () => setExpired(request);
    const onClick = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest('[data-note-search-controls]')) return;
      expire();
    };
    const timer = window.setTimeout(expire, FLASH_DURATION);
    document.addEventListener('click', onClick, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('click', onClick, true);
    };
  }, [flashing, request]);

  return flashing;
}
