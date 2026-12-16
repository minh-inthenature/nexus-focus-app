import { useCallback } from 'react';

interface EditorPosition {
  start: number;
  end: number;
}

function read(key: string): string | null {
  try {
    return sessionStorage.getItem(`nexus:note-position:${key}`);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    sessionStorage.setItem(`nexus:note-position:${key}`, value);
  } catch {
    // Position persistence is optional when storage is unavailable.
  }
}

export function readEditorSelection(key: string): EditorPosition {
  const [start, end] = (read(`${key}:selection`) ?? '').split(',').map(Number);
  return { start: Math.max(0, start || 0), end: Math.max(0, end || 0) };
}

export function saveEditorSelection(key: string, start: number, end: number) {
  write(`${key}:selection`, `${start},${end}`);
}

export function readEditorScroll(key: string) {
  const [top, left] = (read(`${key}:scroll`) ?? '').split(',').map(Number);
  return { top: top || 0, left: left || 0 };
}

export function saveEditorScroll(key: string, top: number, left: number) {
  write(`${key}:scroll`, `${top},${left}`);
}

export function useEditorScroll(key: string) {
  return useCallback((element: HTMLElement | null) => {
    if (!element) return;
    const { top, left } = readEditorScroll(key);
    let restoring = Boolean(top || left);
    const userEvents = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
    const finishRestore = () => {
      restoring = false;
      observer.disconnect();
      for (const event of userEvents) element.removeEventListener(event, finishRestore);
    };
    const restore = () => {
      if (!restoring) return;
      element.scrollTop = top;
      element.scrollLeft = left;
      if (Math.abs(element.scrollTop - top) < 1 && Math.abs(element.scrollLeft - left) < 1) {
        finishRestore();
      }
    };
    const observer = new ResizeObserver(restore);
    if (restoring) {
      // Lazy editors and previews can grow after the scroll container mounts.
      observer.observe(element);
      if (element.firstElementChild) observer.observe(element.firstElementChild);
      for (const event of userEvents) element.addEventListener(event, finishRestore, { passive: true });
      restore();
    }
    const save = () => {
      if (!restoring) saveEditorScroll(key, element.scrollTop, element.scrollLeft);
    };
    element.addEventListener('scroll', save, { passive: true });
    return () => {
      finishRestore();
      element.removeEventListener('scroll', save);
    };
  }, [key]);
}
