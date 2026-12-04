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
