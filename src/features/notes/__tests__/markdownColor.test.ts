import type { Root } from 'hast';
import { describe, expect, it } from 'vitest';
import { extractTags } from '../utils/markdown';
import {
  COLOR_PALETTE,
  computeColorWrap,
  computeStripColorTag,
} from '../utils/markdownFormatting';
import {
  MARKDOWN_SANITIZE_SCHEMA,
  rehypeSanitizeColorStyles,
  sanitizeInlineColorStyle,
} from '../utils/markdownSanitize';

function applyEdit(
  doc: string,
  edit: {
    from: number;
    to: number;
    insert: string;
    selectionStart: number;
    selectionEnd: number;
  },
) {
  const nextDoc = doc.slice(0, edit.from) + edit.insert + doc.slice(edit.to);
  return {
    doc: nextDoc,
    selectionStart: edit.selectionStart,
    selectionEnd: edit.selectionEnd,
    selected: nextDoc.slice(edit.selectionStart, edit.selectionEnd),
  };
}

describe('computeColorWrap', () => {
  it('wraps selected text with <span style="color: ...;">', () => {
    const edit = computeColorWrap('hello world', 6, 11, 'color', '#ff5555');
    const res = applyEdit('hello world', edit);

    expect(res.doc).toBe('hello <span style="color: #ff5555;">world</span>');
    expect(res.selected).toBe('world');
  });

  it('places cursor between tags when no text is selected for text color', () => {
    const edit = computeColorWrap('hello ', 6, 6, 'color', '#8be9fd');
    const res = applyEdit('hello ', edit);

    expect(res.doc).toBe('hello <span style="color: #8be9fd;"></span>');
    expect(res.selectionStart).toBe(res.selectionEnd);
    expect(res.doc.slice(0, res.selectionStart)).toBe(
      'hello <span style="color: #8be9fd;">',
    );
  });

  it('wraps selected text with <mark style="background-color: ...; color: ...;">', () => {
    const yellow = COLOR_PALETTE.find((s) => s.name === 'Yellow')!;
    const black = COLOR_PALETTE.find((s) => s.name === 'Black')!;

    const yellowRes = applyEdit(
      'highlight me',
      computeColorWrap('highlight me', 0, 12, 'highlight', yellow.value, yellow.highlightTextColor),
    );
    expect(yellowRes.doc).toBe(
      '<mark style="background-color: #f1fa8c; color: #1e1e1e;">highlight me</mark>',
    );
    expect(yellowRes.selected).toBe('highlight me');

    const blackRes = applyEdit(
      'dark bg',
      computeColorWrap('dark bg', 0, 7, 'highlight', black.value, black.highlightTextColor),
    );
    expect(blackRes.doc).toBe(
      '<mark style="background-color: #1e1e1e; color: #ffffff;">dark bg</mark>',
    );
  });

  it('places cursor between <mark> tags when selection is empty', () => {
    const edit = computeColorWrap('note ', 5, 5, 'highlight', '#f1fa8c', '#1e1e1e');
    const res = applyEdit('note ', edit);

    expect(res.doc).toBe(
      'note <mark style="background-color: #f1fa8c; color: #1e1e1e;"></mark>',
    );
    expect(res.selectionStart).toBe(res.selectionEnd);
    expect(res.doc.slice(res.selectionStart)).toBe('</mark>');
  });

  it('replaces existing outer or inner color tags instead of nesting duplicates', () => {
    const initial = '<span style="color: #ff5555;">important</span>';
    const outerReplaced = applyEdit(
      initial,
      computeColorWrap(initial, 30, 39, 'color', '#50fa7b'),
    );
    expect(outerReplaced.doc).toBe(
      '<span style="color: #50fa7b;">important</span>',
    );
    expect(outerReplaced.selected).toBe('important');

    const innerReplaced = applyEdit(
      initial,
      computeColorWrap(initial, 0, initial.length, 'color', '#bd93f9'),
    );
    expect(innerReplaced.doc).toBe(
      '<span style="color: #bd93f9;">important</span>',
    );
    expect(innerReplaced.selected).toBe('important');
  });
});

describe('computeStripColorTag', () => {
  it('strips an outer <span style="color:..."> wrapper and keeps inner text selected', () => {
    const doc = 'Say <span style="color: #ff5555;">hello</span> now';
    const edit = computeStripColorTag(doc, 34, 39, 'color');
    expect(edit).not.toBeNull();
    const res = applyEdit(doc, edit!);
    expect(res.doc).toBe('Say hello now');
    expect(res.selected).toBe('hello');
  });

  it('strips an inner <mark> wrapper when the full tag is selected', () => {
    const doc = '<mark style="background-color: #f1fa8c; color: #1e1e1e;">note</mark>';
    const edit = computeStripColorTag(doc, 0, doc.length, 'highlight');
    expect(edit).not.toBeNull();
    const res = applyEdit(doc, edit!);
    expect(res.doc).toBe('note');
    expect(res.selected).toBe('note');
  });

  it('strips multiple matching tags inside a broader selection', () => {
    const doc = '<span style="color: #ff5555;">one</span> and <span style="color: #50fa7b;">two</span>';
    const edit = computeStripColorTag(doc, 0, doc.length, 'color');
    expect(edit).not.toBeNull();
    const res = applyEdit(doc, edit!);
    expect(res.doc).toBe('one and two');
    expect(res.selected).toBe('one and two');
  });

  it('returns null when no matching formatting is present', () => {
    expect(computeStripColorTag('plain text', 0, 5, 'color')).toBeNull();
    expect(computeStripColorTag('plain text', 0, 5, 'highlight')).toBeNull();
  });
});

describe('markdownSanitize', () => {
  it('allows only safe color and background-color declarations', () => {
    expect(sanitizeInlineColorStyle('color: #ff5555;')).toBe('color: #ff5555;');
    expect(
      sanitizeInlineColorStyle(
        'background-color: #f1fa8c; color: #1e1e1e; position: fixed; background-image: url(https://evil.test);',
      ),
    ).toBe('background-color: #f1fa8c; color: #1e1e1e;');
    expect(sanitizeInlineColorStyle('color: expression(alert(1))')).toBeNull();
    expect(sanitizeInlineColorStyle('width: 100px')).toBeNull();
  });

  it('strips style attributes from non-span/mark elements while keeping safe color styles', () => {
    const tree: Root = {
      type: 'root',
      children: [
        {
          type: 'element',
          tagName: 'p',
          properties: { style: 'color: red; position: fixed;' },
          children: [
            {
              type: 'element',
              tagName: 'span',
              properties: { style: 'color: #ff5555; font-size: 99px;' },
              children: [{ type: 'text', value: 'red' }],
            },
            {
              type: 'element',
              tagName: 'mark',
              properties: { style: 'background-color: #f1fa8c; color: #1e1e1e;' },
              children: [{ type: 'text', value: 'hi' }],
            },
          ],
        },
      ],
    };

    rehypeSanitizeColorStyles()(tree);

    const p = tree.children[0];
    expect(p?.type).toBe('element');
    if (p && p.type === 'element') {
      expect(p.properties.style).toBeUndefined();
      const span = p.children[0];
      const mark = p.children[1];
      if (span && span.type === 'element') {
        expect(span.properties.style).toBe('color: #ff5555;');
      }
      if (mark && mark.type === 'element') {
        expect(mark.properties.style).toBe(
          'background-color: #f1fa8c; color: #1e1e1e;',
        );
      }
    }
  });

  it('includes mark, span, and custom nexus URI protocols in MARKDOWN_SANITIZE_SCHEMA', () => {
    expect(MARKDOWN_SANITIZE_SCHEMA.tagNames).toContain('mark');
    expect(MARKDOWN_SANITIZE_SCHEMA.tagNames).toContain('span');
    expect(MARKDOWN_SANITIZE_SCHEMA.protocols?.href).toContain('nexus-wikilink');
    expect(MARKDOWN_SANITIZE_SCHEMA.protocols?.href).toContain('nexus-tag');
    expect(MARKDOWN_SANITIZE_SCHEMA.protocols?.href).toContain('nexus-attachment');
    expect(MARKDOWN_SANITIZE_SCHEMA.protocols?.src).toContain('nexus-attachment');
  });
});

describe('extractTags with color HTML tags', () => {
  it('ignores hex colors inside span and mark style attributes while preserving real tags', () => {
    const md = [
      'Project #roadmap update:',
      '<span style="color: #ff5555;">urgent</span>',
      '<mark style="background-color: #f1fa8c; color: #1e1e1e;">highlight</mark>',
      'Status #in-progress',
    ].join(' ');

    expect(extractTags(md)).toEqual(['roadmap', 'in-progress']);
  });
});
