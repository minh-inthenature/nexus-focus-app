import { describe, expect, it } from 'vitest';
import { computeToggleWrap } from '../utils/markdownFormatting';

function applyWrap(
  doc: string,
  from: number,
  to: number,
  before: string,
  after: string,
  placeholder: string,
) {
  const edit = computeToggleWrap(doc, from, to, before, after, placeholder);
  const nextDoc = doc.slice(0, edit.from) + edit.insert + doc.slice(edit.to);
  return {
    doc: nextDoc,
    selectionStart: edit.selectionStart,
    selectionEnd: edit.selectionEnd,
    selected: nextDoc.slice(edit.selectionStart, edit.selectionEnd),
  };
}

describe('computeToggleWrap', () => {
  it('toggles bold (**...**) ON and OFF while preserving selection', () => {
    const wrapped = applyWrap('hello world', 6, 11, '**', '**', 'bold text');
    expect(wrapped.doc).toBe('hello **world**');
    expect(wrapped.selected).toBe('world');
    expect(wrapped.selectionStart).toBe(8);
    expect(wrapped.selectionEnd).toBe(13);

    const unwrapped = applyWrap(
      wrapped.doc,
      wrapped.selectionStart,
      wrapped.selectionEnd,
      '**',
      '**',
      'bold text',
    );
    expect(unwrapped.doc).toBe('hello world');
    expect(unwrapped.selected).toBe('world');
    expect(unwrapped.selectionStart).toBe(6);
    expect(unwrapped.selectionEnd).toBe(11);
  });

  it('toggles italic (*...*) without clobbering surrounding **bold** markers', () => {
    const boldDoc = '**world**';
    const boldItalic = applyWrap(boldDoc, 2, 7, '*', '*', 'italic text');
    expect(boldItalic.doc).toBe('***world***');
    expect(boldItalic.selected).toBe('world');

    const backToBold = applyWrap(
      boldItalic.doc,
      boldItalic.selectionStart,
      boldItalic.selectionEnd,
      '*',
      '*',
      'italic text',
    );
    expect(backToBold.doc).toBe('**world**');
    expect(backToBold.selected).toBe('world');
  });

  it('supports unwrapping when delimiters are included inside the selection', () => {
    const res = applyWrap('~~done~~', 0, 8, '~~', '~~', 'text');
    expect(res.doc).toBe('done');
    expect(res.selected).toBe('done');
  });

  it('toggles inline code, inline math ($...$), and wraps links', () => {
    const codeRes = applyWrap('useEffect', 0, 9, '`', '`', 'code');
    expect(codeRes.doc).toBe('`useEffect`');
    expect(codeRes.selected).toBe('useEffect');

    const mathRes = applyWrap('E = mc^2', 0, 8, '$', '$', 'x^2');
    expect(mathRes.doc).toBe('$E = mc^2$');
    expect(mathRes.selected).toBe('E = mc^2');

    const linkRes = applyWrap('Nexus docs', 0, 10, '[', '](url)', 'link text');
    expect(linkRes.doc).toBe('[Nexus docs](url)');
    expect(linkRes.selected).toBe('Nexus docs');
  });

  it('inserts placeholder text and selects it when selection is empty', () => {
    const res = applyWrap('Start ', 6, 6, '**', '**', 'bold text');
    expect(res.doc).toBe('Start **bold text**');
    expect(res.selected).toBe('bold text');
  });
});
