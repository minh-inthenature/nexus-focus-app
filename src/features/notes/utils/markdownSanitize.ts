import type { Element, Root } from 'hast';
import { defaultSchema, type Options as SanitizeSchema } from 'rehype-sanitize';

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const FUNCTION_COLOR_RE = /^(?:rgba?|hsla?)\(\s*[\d.%\s,/]+\)$/;
const NAMED_COLOR_RE = /^[a-zA-Z]{3,20}$/;

const ALLOWED_COLOR_TAGS = new Set(['span', 'mark']);

function isSafeColorValue(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  return (
    HEX_COLOR_RE.test(trimmed) ||
    FUNCTION_COLOR_RE.test(trimmed) ||
    NAMED_COLOR_RE.test(trimmed)
  );
}

/**
 * Sanitizes an inline `style` string so only safe `color` and
 * `background-color` CSS declarations remain.
 */
export function sanitizeInlineColorStyle(rawStyle: string): string | null {
  const declarations = rawStyle.split(';');
  const safeParts: string[] = [];

  for (const decl of declarations) {
    const trimmed = decl.trim();
    if (!trimmed) continue;
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx === -1) continue;

    const prop = trimmed.slice(0, colonIdx).trim().toLowerCase();
    const val = trimmed.slice(colonIdx + 1).trim();
    if (prop !== 'color' && prop !== 'background-color') continue;
    if (!isSafeColorValue(val)) continue;

    safeParts.push(`${prop}: ${val};`);
  }

  return safeParts.length > 0 ? safeParts.join(' ') : null;
}

const baseTagNames = defaultSchema.tagNames ?? [];
const baseAttributes = defaultSchema.attributes ?? {};

export const MARKDOWN_SANITIZE_SCHEMA: SanitizeSchema = {
  ...defaultSchema,
  tagNames: Array.from(new Set([...baseTagNames, 'span', 'mark'])),
  protocols: {
    ...defaultSchema.protocols,
    href: [
      ...(defaultSchema.protocols?.href ?? []),
      'tel',
      'nexus-wikilink',
      'nexus-tag',
      'nexus-attachment',
      'nexus-asset',
    ],
    src: [
      ...(defaultSchema.protocols?.src ?? []),
      'nexus-attachment',
      'nexus-asset',
    ],
  },
  attributes: {
    ...baseAttributes,
    code: [
      ...(baseAttributes.code ?? []),
      ['className', /^language-./, 'math-inline', 'math-display'],
    ],
    span: [
      ...(baseAttributes.span ?? []),
      'style',
      ['className', 'math', 'math-inline'],
    ],
    div: [
      ...(baseAttributes.div ?? []),
      ['className', 'math', 'math-display'],
    ],
    mark: [...(baseAttributes.mark ?? []), 'style'],
    li: [...(baseAttributes.li ?? []), ['className', 'task-list-item']],
    ul: [...(baseAttributes.ul ?? []), ['className', 'contains-task-list']],
    input: [
      ...(baseAttributes.input ?? []),
      ['type', 'checkbox'],
      'checked',
      'disabled',
    ],
  },
};

/**
 * Rehype plugin that strips inline `style` attributes from every element except
 * `<span>` and `<mark>`, and filters those down to safe `color` / `background-color` values.
 */
export function rehypeSanitizeColorStyles() {
  return (tree: Root) => {
    const visit = (node: Root | Element) => {
      if (node.type === 'element') {
        const props = node.properties;
        if (props && 'style' in props) {
          if (ALLOWED_COLOR_TAGS.has(node.tagName) && typeof props.style === 'string') {
            const safeStyle = sanitizeInlineColorStyle(props.style);
            if (safeStyle) {
              props.style = safeStyle;
            } else {
              delete props.style;
            }
          } else {
            delete props.style;
          }
        }
      }

      if ('children' in node && Array.isArray(node.children)) {
        for (const child of node.children) {
          if (child.type === 'element') {
            visit(child);
          }
        }
      }
    };

    visit(tree);
  };
}
