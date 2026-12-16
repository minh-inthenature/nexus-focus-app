import type { Element, Root } from 'hast';

export function withNoteSearch(path: string, query: string) {
  const term = query.trim();
  return term ? `${path}?${new URLSearchParams({ q: term })}` : path;
}

export function findNoteMatches(text: string, term: string) {
  if (!term) return [];
  const literal = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return Array.from(text.matchAll(new RegExp(literal, 'giu')), (match) => ({
    from: match.index,
    to: match.index + match[0].length,
  }));
}

export function rehypeNoteSearch(term: string) {
  return (tree: Root) => {
    function visit(parent: Root | Element) {
      parent.children = parent.children.flatMap((node) => {
        if (node.type === 'element') {
          const classes = node.properties.className;
          const excludedClass = Array.isArray(classes) && classes.some(
            (name) => name === 'katex' || name === 'katex-display' || name === 'language-excalidraw',
          );
          if (!excludedClass && !node.properties.ariaHidden &&
              !['script', 'style', 'math', 'svg'].includes(node.tagName)) {
            visit(node);
          }
        }
        if (node.type !== 'text') return [node];

        const matches = findNoteMatches(node.value, term);
        if (!matches.length) return [node];
        const children: typeof parent.children = [];
        let offset = 0;
        for (const { from, to } of matches) {
          if (from > offset) children.push({ type: 'text', value: node.value.slice(offset, from) });
          children.push({
            type: 'element',
            tagName: 'mark',
            properties: { className: ['nexus-search-flash'] },
            children: [{ type: 'text', value: node.value.slice(from, to) }],
          });
          offset = to;
        }
        if (offset < node.value.length) {
          children.push({ type: 'text', value: node.value.slice(offset) });
        }
        return children;
      });
    }
    visit(tree);
  };
}
