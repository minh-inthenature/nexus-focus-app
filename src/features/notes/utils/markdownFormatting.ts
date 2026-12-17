export interface WrapEditResult {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
}

function countContiguousLeft(doc: string, index: number, char: string): number {
  let count = 0;
  let pos = index - 1;
  while (pos >= 0 && doc[pos] === char) {
    count += 1;
    pos -= 1;
  }
  return count;
}

function countContiguousRight(doc: string, index: number, char: string): number {
  let count = 0;
  let pos = index;
  while (pos < doc.length && doc[pos] === char) {
    count += 1;
    pos += 1;
  }
  return count;
}

function hasOuterWrapper(
  doc: string,
  from: number,
  to: number,
  before: string,
  after: string,
): boolean {
  if (from < before.length || to + after.length > doc.length) {
    return false;
  }
  if (
    doc.slice(from - before.length, from) !== before ||
    doc.slice(to, to + after.length) !== after
  ) {
    return false;
  }
  // Avoid matching a single `*` inside `**bold**` or `$` inside `$$block$$`.
  if (before.length === 1 && before === after) {
    const leftCount = countContiguousLeft(doc, from, before);
    const rightCount = countContiguousRight(doc, to, after);
    return leftCount % 2 === 1 && rightCount % 2 === 1;
  }
  return true;
}

function hasInnerWrapper(
  selected: string,
  before: string,
  after: string,
): boolean {
  if (
    selected.length < before.length + after.length ||
    !selected.startsWith(before) ||
    !selected.endsWith(after)
  ) {
    return false;
  }
  if (before.length === 1 && before === after) {
    let leftCount = 0;
    while (leftCount < selected.length && selected[leftCount] === before) {
      leftCount += 1;
    }
    let rightCount = 0;
    while (
      rightCount < selected.length &&
      selected[selected.length - 1 - rightCount] === after
    ) {
      rightCount += 1;
    }
    return leftCount % 2 === 1 && rightCount % 2 === 1;
  }
  return true;
}

/**
 * Computes a toggle wrap/unwrap edit for Markdown inline delimiters, preserving
 * the inner selection cleanly so repeated toggles flip formatting on and off.
 */
export function computeToggleWrap(
  doc: string,
  from: number,
  to: number,
  before: string,
  after: string,
  placeholderText: string,
): WrapEditResult {
  if (from === to) {
    const insert = `${before}${placeholderText}${after}`;
    return {
      from,
      to,
      insert,
      selectionStart: from + before.length,
      selectionEnd: from + before.length + placeholderText.length,
    };
  }

  const selected = doc.slice(from, to);

  if (hasOuterWrapper(doc, from, to, before, after)) {
    const nextFrom = from - before.length;
    return {
      from: nextFrom,
      to: to + after.length,
      insert: selected,
      selectionStart: nextFrom,
      selectionEnd: nextFrom + selected.length,
    };
  }

  if (hasInnerWrapper(selected, before, after)) {
    const inner = selected.slice(before.length, selected.length - after.length);
    return {
      from,
      to,
      insert: inner,
      selectionStart: from,
      selectionEnd: from + inner.length,
    };
  }

  const insert = `${before}${selected}${after}`;
  return {
    from,
    to,
    insert,
    selectionStart: from + before.length,
    selectionEnd: from + before.length + selected.length,
  };
}

export interface ColorSwatch {
  readonly name: string;
  readonly value: string;
  readonly highlightTextColor: string;
}

export const COLOR_PALETTE: readonly ColorSwatch[] = [
  { name: 'Red', value: '#ff5555', highlightTextColor: '#1e1e1e' },
  { name: 'Orange', value: '#ffb86c', highlightTextColor: '#1e1e1e' },
  { name: 'Yellow', value: '#f1fa8c', highlightTextColor: '#1e1e1e' },
  { name: 'Green', value: '#50fa7b', highlightTextColor: '#1e1e1e' },
  { name: 'Cyan', value: '#8be9fd', highlightTextColor: '#1e1e1e' },
  { name: 'Purple', value: '#bd93f9', highlightTextColor: '#1e1e1e' },
  { name: 'Pink', value: '#ff79c6', highlightTextColor: '#1e1e1e' },
  { name: 'White', value: '#ffffff', highlightTextColor: '#1e1e1e' },
  { name: 'Black', value: '#1e1e1e', highlightTextColor: '#ffffff' },
];

export type ColorFormatKind = 'color' | 'highlight';

const COLOR_SPAN_OPEN_TRAILING_RE = /<span\b[^>]*\bstyle=["'][^"']*\bcolor\s*:[^"']*["'][^>]*>$/i;
const COLOR_SPAN_OPEN_FULL_RE = /^<span\b[^>]*\bstyle=["'][^"']*\bcolor\s*:[^"']*["'][^>]*>([\s\S]*)<\/span>$/i;
const COLOR_SPAN_OPEN_GLOBAL_RE = /<span\b[^>]*\bstyle=["'][^"']*\bcolor\s*:[^"']*["'][^>]*>|<\/span>/gi;

const MARK_OPEN_TRAILING_RE = /<mark\b[^>]*>$/i;
const MARK_OPEN_FULL_RE = /^<mark\b[^>]*>([\s\S]*)<\/mark>$/i;
const MARK_OPEN_GLOBAL_RE = /<mark\b[^>]*>|<\/mark>/gi;

function buildColorTags(
  kind: ColorFormatKind,
  color: string,
  highlightTextColor = '#1e1e1e',
): { open: string; close: string } {
  if (kind === 'color') {
    return {
      open: `<span style="color: ${color};">`,
      close: '</span>',
    };
  }
  return {
    open: `<mark style="background-color: ${color}; color: ${highlightTextColor};">`,
    close: '</mark>',
  };
}

function getTagMatchers(kind: ColorFormatKind) {
  if (kind === 'color') {
    return {
      closeTag: '</span>',
      openTrailingRe: COLOR_SPAN_OPEN_TRAILING_RE,
      fullWrapRe: COLOR_SPAN_OPEN_FULL_RE,
      stripGlobalRe: COLOR_SPAN_OPEN_GLOBAL_RE,
    };
  }
  return {
    closeTag: '</mark>',
    openTrailingRe: MARK_OPEN_TRAILING_RE,
    fullWrapRe: MARK_OPEN_FULL_RE,
    stripGlobalRe: MARK_OPEN_GLOBAL_RE,
  };
}

/**
 * Wraps the current selection in a `<span style="color: ...;">` or
 * `<mark style="background-color: ...; color: ...;">` tag, replacing an
 * existing outer/inner wrapper of the same kind instead of nesting.
 * With an empty selection, inserts the empty tag pair and places the cursor
 * directly between the tags.
 */
export function computeColorWrap(
  doc: string,
  from: number,
  to: number,
  kind: ColorFormatKind,
  color: string,
  highlightTextColor = '#1e1e1e',
): WrapEditResult {
  const { open, close } = buildColorTags(kind, color, highlightTextColor);

  if (from === to) {
    const insert = `${open}${close}`;
    const cursor = from + open.length;
    return {
      from,
      to,
      insert,
      selectionStart: cursor,
      selectionEnd: cursor,
    };
  }

  const selected = doc.slice(from, to);
  const { closeTag, openTrailingRe, fullWrapRe } = getTagMatchers(kind);

  const beforeDoc = doc.slice(0, from);
  const afterDoc = doc.slice(to);
  const openBeforeMatch = openTrailingRe.exec(beforeDoc);
  if (openBeforeMatch && afterDoc.toLowerCase().startsWith(closeTag)) {
    const replaceFrom = from - openBeforeMatch[0].length;
    const replaceTo = to + closeTag.length;
    const insert = `${open}${selected}${close}`;
    return {
      from: replaceFrom,
      to: replaceTo,
      insert,
      selectionStart: replaceFrom + open.length,
      selectionEnd: replaceFrom + open.length + selected.length,
    };
  }

  const innerMatch = fullWrapRe.exec(selected);
  if (innerMatch && !(innerMatch[1] ?? '').toLowerCase().includes(closeTag)) {
    const inner = innerMatch[1] ?? '';
    const insert = `${open}${inner}${close}`;
    return {
      from,
      to,
      insert,
      selectionStart: from + open.length,
      selectionEnd: from + open.length + inner.length,
    };
  }

  const insert = `${open}${selected}${close}`;
  return {
    from,
    to,
    insert,
    selectionStart: from + open.length,
    selectionEnd: from + open.length + selected.length,
  };
}

/**
 * Strips `<span style="color:...">...</span>` or `<mark ...>...</mark>`
 * formatting around or inside the current selection, returning `null` if no
 * matching tags are found.
 */
export function computeStripColorTag(
  doc: string,
  from: number,
  to: number,
  kind: ColorFormatKind,
): WrapEditResult | null {
  const { closeTag, openTrailingRe, fullWrapRe, stripGlobalRe } =
    getTagMatchers(kind);

  const beforeDoc = doc.slice(0, from);
  const afterDoc = doc.slice(to);
  const selected = doc.slice(from, to);

  // Case 1: Outer wrapper immediately surrounding the selection/cursor
  const openBeforeMatch = openTrailingRe.exec(beforeDoc);
  if (openBeforeMatch && afterDoc.toLowerCase().startsWith(closeTag)) {
    const replaceFrom = from - openBeforeMatch[0].length;
    const replaceTo = to + closeTag.length;
    return {
      from: replaceFrom,
      to: replaceTo,
      insert: selected,
      selectionStart: replaceFrom,
      selectionEnd: replaceFrom + selected.length,
    };
  }

  if (from === to) {
    return null;
  }

  // Case 2: Selection itself starts and ends with a single matching wrapper
  const innerMatch = fullWrapRe.exec(selected);
  if (innerMatch && !(innerMatch[1] ?? '').toLowerCase().includes(closeTag)) {
    const inner = innerMatch[1] ?? '';
    return {
      from,
      to,
      insert: inner,
      selectionStart: from,
      selectionEnd: from + inner.length,
    };
  }

  // Case 3: Selection contains one or more matching tags inside
  stripGlobalRe.lastIndex = 0;
  if (stripGlobalRe.test(selected)) {
    stripGlobalRe.lastIndex = 0;
    const stripped = selected.replace(stripGlobalRe, '');
    return {
      from,
      to,
      insert: stripped,
      selectionStart: from,
      selectionEnd: from + stripped.length,
    };
  }

  return null;
}
