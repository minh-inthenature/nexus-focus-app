import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCanvasScene } from '../utils/canvasNote';
import { sanitizeExcalidrawSvgMarkup } from '../utils/excalidrawSvg';

describe('AUD-012 & AUD-028 — Excalidraw SVG isolation, Wandbox consent, and Web CSP', () => {
  it('strips external tracking URLs and SVG payloads from canvas files while keeping valid base64 images', () => {
    const validPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const raw = JSON.stringify({
      type: 'excalidraw',
      version: 2,
      elements: [],
      files: {
        tracker: { id: 'tracker', dataURL: 'https://attacker.invalid/t.png' },
        evilSvg: { id: 'evilSvg', dataURL: 'data:image/svg+xml;base64,PHN2Zz4=' },
        okPng: { id: 'okPng', dataURL: validPng },
      },
    });

    const scene = parseCanvasScene(raw);
    expect(scene.files).not.toHaveProperty('tracker');
    expect(scene.files).not.toHaveProperty('evilSvg');
    expect(scene.files).toHaveProperty('okPng');
  });

  it('sanitizes script, foreignObject, inline handlers, and external hrefs from SVG markup', () => {
    const dirty =
      '<svg onload="alert(1)"><script>alert(2)</script><foreignObject><div>x</div></foreignObject><image href="https://evil.invalid/p.png"/><a href="javascript:alert(3)">click</a></svg>';
    const clean = sanitizeExcalidrawSvgMarkup(dirty);
    expect(clean).not.toMatch(/<script/i);
    expect(clean).not.toMatch(/<foreignObject/i);
    expect(clean).not.toMatch(/onload=/i);
    expect(clean).not.toMatch(/https:\/\/evil\.invalid/i);
    expect(clean).not.toMatch(/javascript:/i);
  });

  it('renders Excalidraw previews via isolated image/svg+xml Blob URLs instead of innerHTML', () => {
    const inlineCard = fs.readFileSync(
      path.resolve(process.cwd(), 'src/features/notes/components/InlineDiagramCard.tsx'),
      'utf8',
    );
    const mdEditor = fs.readFileSync(
      path.resolve(process.cwd(), 'src/features/notes/components/MarkdownEditor.tsx'),
      'utf8',
    );
    expect(inlineCard).not.toContain('innerHTML = svgMarkup');
    expect(inlineCard).toContain("type: 'image/svg+xml'");
    expect(inlineCard).toContain('<img');
    expect(mdEditor).not.toContain('svgWrap.innerHTML = svgMarkup');
    expect(mdEditor).toContain("type: 'image/svg+xml'");
    expect(mdEditor).toContain('URL.revokeObjectURL');
  });

  it('discloses remote Wandbox execution and configures CSP + HSTS in vercel.json', () => {
    const toolbar = fs.readFileSync(
      path.resolve(process.cwd(), 'src/features/notes/components/CodeToolbar.tsx'),
      'utf8',
    );
    expect(toolbar).toContain('Run (Remote: Wandbox)');
    expect(toolbar).toContain('hasRemoteCodeExecutionConsent');

    const vercelRaw = fs.readFileSync(
      path.resolve(process.cwd(), 'vercel.json'),
      'utf8',
    );
    const vercel = JSON.parse(vercelRaw) as {
      headers: Array<{ headers: Array<{ key: string; value: string }> }>;
    };
    const allHeaders = vercel.headers.flatMap((h) => h.headers);
    const csp = allHeaders.find((h) => h.key === 'Content-Security-Policy');
    const hsts = allHeaders.find((h) => h.key === 'Strict-Transport-Security');
    expect(csp?.value).toContain("object-src 'none'");
    expect(csp?.value).toContain("frame-ancestors 'none'");
    expect(hsts?.value).toContain('max-age=');
  });
});
