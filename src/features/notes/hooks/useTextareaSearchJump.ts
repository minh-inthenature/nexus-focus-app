import { useLayoutEffect, type RefObject } from 'react';
import { findNoteMatches } from '../utils/noteSearchJump';
import { useNoteSearchFlash, type NoteSearchRequest } from './useNoteSearchJump';

function revealMatch(textarea: HTMLTextAreaElement, from: number, to: number) {
  const style = getComputedStyle(textarea);
  const mirror = document.createElement('div');
  Object.assign(mirror.style, {
    position: 'fixed',
    visibility: 'hidden',
    pointerEvents: 'none',
    boxSizing: 'border-box',
    width: `${textarea.clientWidth}px`,
    font: style.font,
    lineHeight: style.lineHeight,
    letterSpacing: style.letterSpacing,
    direction: style.direction,
    tabSize: style.tabSize,
    padding: style.padding,
    whiteSpace: 'pre-wrap',
    overflowWrap: 'break-word',
  });
  const marker = document.createElement('span');
  marker.textContent = textarea.value.slice(from, to);
  mirror.append(textarea.value.slice(0, from), marker);
  document.body.append(mirror);
  const offset = marker.getBoundingClientRect().top - mirror.getBoundingClientRect().top;
  mirror.remove();
  textarea.scrollTop = offset - textarea.clientHeight / 2;
  textarea.scrollIntoView({ block: 'nearest' });
}

export function useTextareaSearchJump(
  ref: RefObject<HTMLTextAreaElement | null>,
  value: string,
  request?: NoteSearchRequest,
) {
  const flashing = useNoteSearchFlash(request);
  useLayoutEffect(() => {
    const textarea = ref.current;
    if (!textarea || !request) return;
    const matches = findNoteMatches(value, request.term);
    request.reportMatches(matches.length);
    const match = matches[request.index] ?? matches[0];
    if (!flashing || !match) return;
    const { from, to } = match;
    const { selectionStart, selectionEnd, selectionDirection } = textarea;
    textarea.setSelectionRange(from, to);
    textarea.classList.add('nexus-textarea-search-flash');
    revealMatch(textarea, from, to);

    return () => {
      textarea.classList.remove('nexus-textarea-search-flash');
      if (textarea.value === value && textarea.selectionStart === from && textarea.selectionEnd === to) {
        textarea.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
      }
    };
  }, [flashing, ref, request, value]);
}
