import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  Minus,
  Plus,
  RotateCcw,
  Search,
} from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { Button } from '@/components/ui/button';
import { useLocalAssetsStore } from '@/stores/useLocalAssetsStore';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface LocalPdfViewerProps {
  assetId: string;
  fileName: string;
  bytes: Uint8Array;
}

/**
 * Lazy-loaded, 100% offline PDF viewer powered by `pdfjs-dist` with a local
 * bundled worker. Supports page navigation, zoom, text search, and persisted
 * last-viewed page per asset.
 */
export default function LocalPdfViewer({
  assetId,
  fileName,
  bytes,
}: LocalPdfViewerProps) {
  const setPdfLastPage = useLocalAssetsStore((s) => s.setPdfLastPage);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderTaskRef = useRef<{ cancel: () => void } | null>(null);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [pageNumber, setPageNumber] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [scale, setScale] = useState(1.25);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchMatches, setSearchMatches] = useState<number[]>([]);
  const [activeMatchIdx, setActiveMatchIdx] = useState(-1);
  const searchRunIdRef = useRef(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);

    const initialPage =
      useLocalAssetsStore.getState().pdfLastPageByAssetId[assetId] ?? 1;
    const task = pdfjsLib.getDocument({ data: bytes });
    void task.promise
      .then((doc) => {
        if (!active) {
          return;
        }
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        const clamped = Math.min(Math.max(1, initialPage), doc.numPages);
        setPageNumber(clamped);
        setPageInput(String(clamped));
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err instanceof Error ? err.message : 'Unable to open this PDF file.',
        );
        setLoading(false);
      });

    return () => {
      active = false;
      searchRunIdRef.current += 1;
      renderTaskRef.current?.cancel();
      void task.destroy();
    };
  }, [assetId, bytes]);

  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return;
    let cancelled = false;
    renderTaskRef.current?.cancel();

    void pdfDoc
      .getPage(pageNumber)
      .then((page) => {
        if (cancelled || !canvasRef.current) return;
        const viewport = page.getViewport({ scale });
        const canvas = canvasRef.current;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const renderTask = page.render({
          canvas,
          canvasContext: ctx,
          viewport,
        });
        renderTaskRef.current = renderTask;
        void renderTask.promise.catch(() => {
          // cancelled render
        });
      })
      .catch(() => {
        // Document destroyed or page load cancelled
      });

    return () => {
      cancelled = true;
      renderTaskRef.current?.cancel();
    };
  }, [pdfDoc, pageNumber, scale]);

  const goToPage = useCallback(
    (next: number) => {
      if (numPages <= 0) return;
      const clamped = Math.min(Math.max(1, next), numPages);
      setPageNumber(clamped);
      setPageInput(String(clamped));
      setPdfLastPage(assetId, clamped);
    },
    [assetId, numPages, setPdfLastPage],
  );

  const runSearch = useCallback(async () => {
    if (!pdfDoc) return;
    const runId = ++searchRunIdRef.current;
    const query = searchQuery.trim().toLowerCase();
    if (!query) {
      setSearchMatches([]);
      setActiveMatchIdx(-1);
      setSearching(false);
      return;
    }

    setSearching(true);
    try {
      const matchedPages: number[] = [];
      for (let i = 1; i <= pdfDoc.numPages; i += 1) {
        if (searchRunIdRef.current !== runId) return;
        const page = await pdfDoc.getPage(i);
        try {
          const textContent = await page.getTextContent();
          const text = textContent.items
            .map((item) => ('str' in item ? item.str : ''))
            .join(' ')
            .toLowerCase();
          if (text.includes(query)) {
            matchedPages.push(i);
          }
        } finally {
          page.cleanup();
        }
      }
      if (searchRunIdRef.current !== runId) return;
      setSearchMatches(matchedPages);
      if (matchedPages.length > 0 && matchedPages[0] !== undefined) {
        setActiveMatchIdx(0);
        goToPage(matchedPages[0]);
      } else {
        setActiveMatchIdx(-1);
      }
    } catch {
      // Ignore cancelled search errors when PDF changes or closes
    } finally {
      if (searchRunIdRef.current === runId) {
        setSearching(false);
      }
    }
  }, [goToPage, pdfDoc, searchQuery]);

  const jumpMatch = (delta: number) => {
    if (searchMatches.length === 0) return;
    const nextIdx =
      (activeMatchIdx + delta + searchMatches.length) % searchMatches.length;
    const targetPage = searchMatches[nextIdx];
    if (targetPage !== undefined) {
      setActiveMatchIdx(nextIdx);
      goToPage(targetPage);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
        <span>Rendering {fileName}…</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-center text-sm text-rose-400">
        {error}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card/60 px-3 py-2 [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210]">
        {/* Page navigation */}
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={pageNumber <= 1}
            onClick={() => goToPage(pageNumber - 1)}
            aria-label="Previous page"
            className="h-7 w-7 p-0"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </Button>
          <input
            type="text"
            inputMode="numeric"
            value={pageInput}
            onChange={(e) => setPageInput(e.target.value)}
            onBlur={() => {
              const parsed = Number.parseInt(pageInput, 10);
              if (Number.isFinite(parsed)) {
                goToPage(parsed);
              } else {
                setPageInput(String(pageNumber));
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                const parsed = Number.parseInt(pageInput, 10);
                if (Number.isFinite(parsed)) {
                  goToPage(parsed);
                }
              }
            }}
            aria-label="Current page number"
            className="h-7 w-12 rounded border border-border bg-background text-center text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
          />
          <span className="text-xs text-muted-foreground">/ {numPages}</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={pageNumber >= numPages}
            onClick={() => goToPage(pageNumber + 1)}
            aria-label="Next page"
            className="h-7 w-7 p-0"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>

        {/* Text search */}
        <div className="flex items-center gap-1.5">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void runSearch();
                }
              }}
              placeholder="Search PDF…"
              aria-label="Search text inside PDF"
              className="h-7 w-40 rounded border border-border bg-background pl-7 pr-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
            />
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={searching}
            onClick={() => void runSearch()}
            className="h-7 px-2 text-xs"
          >
            {searching ? 'Finding…' : 'Find'}
          </Button>
          {searchMatches.length > 0 ? (
            <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
              <span>
                {activeMatchIdx + 1}/{searchMatches.length}
              </span>
              <button
                type="button"
                onClick={() => jumpMatch(-1)}
                aria-label="Previous search match"
                className="rounded p-0.5 hover:bg-accent hover:text-foreground cursor-pointer"
              >
                <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => jumpMatch(1)}
                aria-label="Next search match"
                className="rounded p-0.5 hover:bg-accent hover:text-foreground cursor-pointer"
              >
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : null}
        </div>

        {/* Zoom controls */}
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setScale((s) => Math.max(0.5, Math.round((s - 0.25) * 100) / 100))}
            aria-label="Zoom out"
            className="h-7 w-7 p-0"
          >
            <Minus className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <span className="w-11 text-center text-xs text-muted-foreground">
            {Math.round(scale * 100)}%
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setScale((s) => Math.min(3, Math.round((s + 0.25) * 100) / 100))}
            aria-label="Zoom in"
            className="h-7 w-7 p-0"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setScale(1.25)}
            aria-label="Reset zoom"
            title="Reset zoom"
            className="h-7 w-7 p-0"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>

      {/* Canvas scroll surface */}
      <div className="flex min-h-0 flex-1 justify-center overflow-auto bg-muted/30 p-4">
        <canvas
          ref={canvasRef}
          className="rounded border border-border bg-white shadow-sm"
        />
      </div>
    </div>
  );
}
