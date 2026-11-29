export interface DelimiterEditResult {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
}

export const DELIMITER_PAIRS: Readonly<Record<string, string>> = {
  $: '$',
  '*': '*',
  '`': '`',
  '(': ')',
  '[': ']',
  '{': '}',
};

const SYMMETRIC_DELIMITERS = new Set(['$', '*', '`']);
const DOUBLE_EXPANDABLE_DELIMITERS = new Set(['$', '*']);
const CLOSING_ASYMMETRIC = new Set([')', ']', '}']);

/**
 * Returns true when an opening symmetric delimiter sits at the start of text,
 * after whitespace, or immediately after an opening bracket (`(`, `[`, `{`).
 * Distinguishes empty pairs like `$|$` or `*|*` from the end of `$$x + y$|$`.
 */
function isOpeningPosition(doc: string, openIdx: number): boolean {
  if (openIdx <= 0) return true;
  const before = doc[openIdx - 1] ?? '';
  return /\s|[([{]/.test(before);
}

/**
 * Computes Obsidian-style auto-closing, double-delimiter expansion, selection
 * wrapping, and smart skip-over edits for single-character editor input.
 */
export function computeMarkdownDelimiterInput(
  doc: string,
  from: number,
  to: number,
  input: string,
): DelimiterEditResult | null {
  if (input.length !== 1) return null;

  // Rule 3: Wrap selected text with matching pair and preserve inner selection
  if (from < to) {
    const close = DELIMITER_PAIRS[input];
    if (!close) return null;
    const selected = doc.slice(from, to);
    return {
      from,
      to,
      insert: `${input}${selected}${close}`,
      selectionStart: from + 1,
      selectionEnd: to + 1,
    };
  }

  const pos = from;
  const prevChar = pos > 0 ? (doc[pos - 1] ?? '') : '';
  const nextChar = pos < doc.length ? (doc[pos] ?? '') : '';

  // Respect escaped characters (e.g. `\$`, `\*`)
  if (prevChar === '\\') {
    return null;
  }

  // Rule 2: Expand empty `$|$` -> `$$|$$` and `*|*` -> `**|**`
  if (
    DOUBLE_EXPANDABLE_DELIMITERS.has(input) &&
    prevChar === input &&
    nextChar === input &&
    doc[pos - 2] !== input &&
    doc[pos + 1] !== input &&
    isOpeningPosition(doc, pos - 1)
  ) {
    return {
      from: pos,
      to: pos,
      insert: `${input}${input}`,
      selectionStart: pos + 1,
      selectionEnd: pos + 1,
    };
  }

  // Rule 4: Smart skip-over when cursor precedes a matching closing delimiter
  if (
    (SYMMETRIC_DELIMITERS.has(input) || CLOSING_ASYMMETRIC.has(input)) &&
    nextChar === input
  ) {
    return {
      from: pos,
      to: pos,
      insert: '',
      selectionStart: pos + 1,
      selectionEnd: pos + 1,
    };
  }

  // Rule 1: Auto-close opening delimiter and center the cursor
  const close = DELIMITER_PAIRS[input];
  if (close) {
    return {
      from: pos,
      to: pos,
      insert: `${input}${close}`,
      selectionStart: pos + 1,
      selectionEnd: pos + 1,
    };
  }

  return null;
}

/**
 * Deletes both opening and closing characters at once when Backspace is pressed
 * directly between an empty matching pair (e.g., `$|$`, `*|*`, `$$|$$`, `(|)`).
 */
export function computeMarkdownDelimiterBackspace(
  doc: string,
  from: number,
  to: number,
): DelimiterEditResult | null {
  if (from !== to || from <= 0 || from >= doc.length) return null;

  const prevChar = doc[from - 1] ?? '';
  const nextChar = doc[from] ?? '';
  if (DELIMITER_PAIRS[prevChar] !== nextChar) return null;

  if (SYMMETRIC_DELIMITERS.has(prevChar)) {
    const singleEmptyOpening = isOpeningPosition(doc, from - 1);
    const doubleEmptyCenter =
      doc[from - 2] === prevChar &&
      doc[from + 1] === nextChar &&
      isOpeningPosition(doc, from - 2);

    if (!singleEmptyOpening && !doubleEmptyCenter) {
      return null;
    }
  }

  return {
    from: from - 1,
    to: from + 1,
    insert: '',
    selectionStart: from - 1,
    selectionEnd: from - 1,
  };
}

/**
 * Applies a `DelimiterEditResult` onto a plain string document (used by `<textarea>`).
 */
export function applyDelimiterEdit(
  doc: string,
  edit: DelimiterEditResult,
): string {
  return `${doc.slice(0, edit.from)}${edit.insert}${doc.slice(edit.to)}`;
}
