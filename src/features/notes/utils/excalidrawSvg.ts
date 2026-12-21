import {
  normalizeCanvasBgForTheme,
  parseCanvasScene,
} from '@/features/notes/utils/canvasNote';

const MAX_SVG_CACHE = 80;
const MAX_CACHED_PREVIEW_CHARS = 64_000;
const svgCache = new Map<string, string>();
const pendingPreviews = new Map<string, Promise<string | null>>();

/**
 * Lazily renders an Excalidraw scene JSON string into responsive inline SVG
 * markup matched to Nexus's active light/dark theme, caching rendered output
 * so repeated Markdown edits do not re-render unchanged diagram blocks.
 */
export function renderExcalidrawSvg(
  rawJson: string,
  isDark: boolean,
): Promise<string | null> {
  const cacheKey = (isDark ? 'dark:' : 'light:') + rawJson.trim();
  const cached = svgCache.get(cacheKey);
  if (cached !== undefined) {
    svgCache.delete(cacheKey);
    svgCache.set(cacheKey, cached);
    return Promise.resolve(cached);
  }

  const pending = pendingPreviews.get(cacheKey);
  if (pending) return pending;

  const preview = exportPreview(rawJson, isDark).then((markup) => {
    if (markup && cacheKey.length + markup.length <= MAX_CACHED_PREVIEW_CHARS) {
      if (svgCache.size >= MAX_SVG_CACHE) {
        const oldestKey = svgCache.keys().next().value;
        if (oldestKey !== undefined) svgCache.delete(oldestKey);
      }
      svgCache.set(cacheKey, markup);
    }
    return markup;
  }).finally(() => {
    pendingPreviews.delete(cacheKey);
  });
  pendingPreviews.set(cacheKey, preview);
  return preview;
}

/**
 * Defense-in-depth SVG sanitizer stripping active content, foreignObject,
 * inline event handlers, javascript: URIs, and external image references (AUD-012).
 */
export function sanitizeExcalidrawSvgMarkup(svgMarkup: string): string {
  return svgMarkup
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<script\b[^>]*\/>/gi, '')
    .replace(/<foreignObject\b[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(
      /\s+(?:xlink:)?href\s*=\s*(?:"\s*(?:javascript:|https?:|\/\/)[^"]*"|'\s*(?:javascript:|https?:|\/\/)[^']*')/gi,
      '',
    );
}

async function exportPreview(rawJson: string, isDark: boolean): Promise<string | null> {
  const scene = parseCanvasScene(rawJson);
  const activeElements = scene.elements.filter((el) => !el.isDeleted);
  if (activeElements.length === 0) {
    return null;
  }

  const { exportToSvg } = await import('@excalidraw/excalidraw');
  const viewBackgroundColor = normalizeCanvasBgForTheme(
    scene.appState.viewBackgroundColor,
    isDark,
  );

  const svgElement = await exportToSvg({
    elements: activeElements as never,
    appState: {
      exportBackground: viewBackgroundColor !== 'transparent',
      exportWithDarkMode: isDark,
      exportPadding: 16,
      viewBackgroundColor:
        viewBackgroundColor === 'transparent' ? '#ffffff' : viewBackgroundColor,
    },
    files: (scene.files ?? {}) as never,
    exportPadding: 16,
    skipInliningFonts: true,
  });

  svgElement.removeAttribute('width');
  svgElement.removeAttribute('height');
  svgElement.style.maxWidth = '100%';
  svgElement.style.maxHeight = '340px';
  svgElement.style.width = '100%';
  svgElement.style.height = 'auto';
  svgElement.style.display = 'block';
  if (viewBackgroundColor === 'transparent') {
    svgElement.style.backgroundColor = 'transparent';
  }

  return sanitizeExcalidrawSvgMarkup(svgElement.outerHTML);
}
