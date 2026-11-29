import { describe, expect, it } from 'vitest';
import {
  applyDelimiterEdit,
  computeMarkdownDelimiterBackspace,
  computeMarkdownDelimiterInput,
} from '../utils/markdownDelimiters';

function typeAt(doc: string, from: number, to: number, ch: string) {
  const edit = computeMarkdownDelimiterInput(doc, from, to, ch);
  if (!edit) return null;
  return {
    doc: applyDelimiterEdit(doc, edit),
    from: edit.selectionStart,
    to: edit.selectionEnd,
  };
}

function backspaceAt(doc: string, pos: number) {
  const edit = computeMarkdownDelimiterBackspace(doc, pos, pos);
  if (!edit) return null;
  return {
    doc: applyDelimiterEdit(doc, edit),
    pos: edit.selectionStart,
  };
}

describe('markdownDelimiters (Obsidian-style auto-closing)', () => {
  it('auto-closes $, *, `, (, [, { with cursor centered', () => {
    expect(typeAt('', 0, 0, '$')).toEqual({ doc: '$$', from: 1, to: 1 });
    expect(typeAt('Hello ', 6, 6, '*')).toEqual({
      doc: 'Hello **',
      from: 7,
      to: 7,
    });
    expect(typeAt('', 0, 0, '`')).toEqual({ doc: '``', from: 1, to: 1 });
    expect(typeAt('fn', 2, 2, '(')).toEqual({ doc: 'fn()', from: 3, to: 3 });
    expect(typeAt('', 0, 0, '[')).toEqual({ doc: '[]', from: 1, to: 1 });
    expect(typeAt('', 0, 0, '{')).toEqual({ doc: '{}', from: 1, to: 1 });
  });

  it('expands empty $|$ to $$|$$ and *|* to **|** for block math and bold', () => {
    expect(typeAt('$$', 1, 1, '$')).toEqual({ doc: '$$$$', from: 2, to: 2 });
    expect(typeAt('**', 1, 1, '*')).toEqual({ doc: '****', from: 2, to: 2 });
    expect(typeAt('Text **', 6, 6, '*')).toEqual({
      doc: 'Text ****',
      from: 7,
      to: 7,
    });
  });

  it('wraps selected text with matching pairs and keeps inner selection for second press', () => {
    const first = typeAt('E=mc^2', 0, 6, '$');
    expect(first).toEqual({ doc: '$E=mc^2$', from: 1, to: 7 });

    const second = typeAt(first!.doc, first!.from, first!.to, '$');
    expect(second).toEqual({ doc: '$$E=mc^2$$', from: 2, to: 8 });

    const bold1 = typeAt('bold', 0, 4, '*');
    expect(bold1).toEqual({ doc: '*bold*', from: 1, to: 5 });
    const bold2 = typeAt(bold1!.doc, bold1!.from, bold1!.to, '*');
    expect(bold2).toEqual({ doc: '**bold**', from: 2, to: 6 });

    expect(typeAt('arg', 0, 3, '(')).toEqual({ doc: '(arg)', from: 1, to: 4 });
  });

  it('skips over closing delimiters cleanly without breaking empty-pair expansion', () => {
    expect(typeAt('$x + y$', 6, 6, '$')).toEqual({
      doc: '$x + y$',
      from: 7,
      to: 7,
    });
    expect(typeAt('$$x + y$$', 7, 7, '$')).toEqual({
      doc: '$$x + y$$',
      from: 8,
      to: 8,
    });
    expect(typeAt('$$x + y$$', 8, 8, '$')).toEqual({
      doc: '$$x + y$$',
      from: 9,
      to: 9,
    });
    expect(typeAt('**bold**', 6, 6, '*')).toEqual({
      doc: '**bold**',
      from: 7,
      to: 7,
    });
    expect(typeAt('**bold**', 7, 7, '*')).toEqual({
      doc: '**bold**',
      from: 8,
      to: 8,
    });
    expect(typeAt('(abc)', 4, 4, ')')).toEqual({
      doc: '(abc)',
      from: 5,
      to: 5,
    });
  });

  it('deletes both empty matching delimiters on Backspace without breaking filled pairs', () => {
    expect(backspaceAt('$$', 1)).toEqual({ doc: '', pos: 0 });
    expect(backspaceAt('**', 1)).toEqual({ doc: '', pos: 0 });
    expect(backspaceAt('$$$$', 2)).toEqual({ doc: '$$', pos: 1 });
    expect(backspaceAt('****', 2)).toEqual({ doc: '**', pos: 1 });
    expect(backspaceAt('()', 1)).toEqual({ doc: '', pos: 0 });
    expect(backspaceAt('[]', 1)).toEqual({ doc: '', pos: 0 });
    expect(backspaceAt('{}', 1)).toEqual({ doc: '', pos: 0 });
    expect(backspaceAt('``', 1)).toEqual({ doc: '', pos: 0 });

    // Inside $$x + y$|$ (cursor between two closing $ after content), normal backspace only removes one $
    expect(backspaceAt('$$x + y$$', 8)).toBeNull();
  });

  it('respects backslash escapes and ignores non-delimiter input', () => {
    expect(typeAt('\\', 1, 1, '$')).toBeNull();
    expect(typeAt('\\', 1, 1, '*')).toBeNull();
    expect(typeAt('abc', 3, 3, 'd')).toBeNull();
  });
});
