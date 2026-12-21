import { lazy, Suspense, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  File,
  HardDrive,
  Loader2,
  Minus,
  Plus,
  RotateCcw,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatBytes } from '@/services/assets/storagePolicy';
import {
  useLocalAssetsStore,
  type LocalAssetRecord,
} from '@/stores/useLocalAssetsStore';

const LazyLocalPdfViewer = lazy(() => import('./LocalPdfViewer'));

export interface LocalAssetViewerModalProps {
  asset: LocalAssetRecord | null;
  onClose: () => void;
}

const MAX_TEXT_PREVIEW_BYTES = 5 * 1024 * 1024; // 5 MB

/**
 * Integrated modal viewer for local-only assets: zoomable image preview,
 * lazy-loaded offline PDF viewer, bounded plain-text preview, and safe
 * external-app handoff for unsupported binary formats.
 */
export function LocalAssetViewerModal({
  asset: assetProp,
  onClose,
}: LocalAssetViewerModalProps) {
  const asset = useLocalAssetsStore((s) =>
    assetProp ? s.assets.find((a) => a.id === assetProp.id) ?? assetProp : null,
  );
  const getAssetObjectUrl = useLocalAssetsStore((s) => s.getAssetObjectUrl);
  const readAssetBytes = useLocalAssetsStore((s) => s.readAssetBytes);
  const openAssetExternal = useLocalAssetsStore((s) => s.openAssetExternal);
  const relinkAsset = useLocalAssetsStore((s) => s.relinkAsset);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [imageZoom, setImageZoom] = useState(1);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [textContent, setTextContent] = useState<string | null>(null);

  useEffect(() => {
    if (!asset) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [asset, onClose]);

  useEffect(() => {
    if (!asset) return;
    let active = true;
    setError(null);
    setImageUrl(null);
    setImageZoom(1);
    setPdfBytes(null);
    setTextContent(null);

    if (asset.missing) {
      return;
    }

    if (asset.category === 'image') {
      setLoading(true);
      void getAssetObjectUrl(asset.id)
        .then((url) => {
          if (!active) return;
          if (!url) {
            setError('Could not load local image preview.');
          } else {
            setImageUrl(url);
          }
          setLoading(false);
        })
        .catch((err) => {
          if (!active) return;
          setError(err instanceof Error ? err.message : 'Failed to load image.');
          setLoading(false);
        });
    } else if (asset.category === 'pdf') {
      setLoading(true);
      void readAssetBytes(asset.id)
        .then((bytes) => {
          if (!active) return;
          setPdfBytes(bytes);
          setLoading(false);
        })
        .catch((err) => {
          if (!active) return;
          setError(err instanceof Error ? err.message : 'Failed to read PDF.');
          setLoading(false);
        });
    } else if (asset.category === 'text') {
      setLoading(true);
      void readAssetBytes(asset.id, MAX_TEXT_PREVIEW_BYTES)
        .then((bytes) => {
          if (!active) return;
          const decoder = new TextDecoder('utf-8', { fatal: false });
          setTextContent(decoder.decode(bytes));
          setLoading(false);
        })
        .catch((err) => {
          if (!active) return;
          setError(err instanceof Error ? err.message : 'Failed to preview text file.');
          setLoading(false);
        });
    }

    return () => {
      active = false;
    };
  }, [asset, getAssetObjectUrl, readAssetBytes]);

  if (!asset) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${asset.fileName}`}
      className="fixed inset-0 z-[100] flex flex-col bg-background/95 backdrop-blur-xs"
    >
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-4 py-2.5 [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210]">
        <div className="flex min-w-0 items-center gap-2.5">
          <HardDrive
            className="h-4 w-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-sm font-medium text-foreground">
                {asset.fileName}
              </h2>
              <span className="shrink-0 rounded border border-border bg-muted/60 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                Local Only
              </span>
              {asset.missing ? (
                <span className="shrink-0 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-400">
                  Missing
                </span>
              ) : null}
            </div>
            <p className="truncate text-[11px] text-muted-foreground">
              {formatBytes(asset.sizeBytes)} · {asset.relativePath}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {asset.category === 'image' && imageUrl ? (
            <div className="mr-2 flex items-center gap-1 rounded-md border border-border bg-background/60 px-1 py-0.5">
              <button
                type="button"
                onClick={() => setImageZoom((z) => Math.max(0.25, z - 0.25))}
                aria-label="Zoom out"
                className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
              >
                <Minus className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <span className="w-10 text-center text-[11px] text-muted-foreground">
                {Math.round(imageZoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setImageZoom((z) => Math.min(4, z + 0.25))}
                aria-label="Zoom in"
                className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setImageZoom(1)}
                aria-label="Reset zoom"
                className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : null}

          {!asset.missing ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void openAssetExternal(asset.id).catch((err) => setError(err instanceof Error ? err.message : 'Unable to open externally.'))}
              className="h-8 gap-1.5 text-xs"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Open in Default App</span>
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void relinkAsset(asset.id)}
              className="h-8 gap-1.5 text-xs"
            >
              <span>Relink File</span>
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onClose}
            aria-label="Close viewer"
            className="h-8 w-8 p-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </header>

      {/* Body */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {asset.missing ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <AlertTriangle className="h-8 w-8 text-amber-400" aria-hidden="true" />
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">
                This local file could not be found on disk
              </p>
              <p className="text-xs text-muted-foreground">
                Expected relative path: <code>{asset.relativePath}</code>
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void relinkAsset(asset.id)}
            >
              Relink Missing File
            </Button>
          </div>
        ) : loading ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
            <span>Loading {asset.fileName}…</span>
          </div>
        ) : error ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <p className="max-w-md text-sm text-muted-foreground">{error}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void openAssetExternal(asset.id)}
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Open in Default App</span>
            </Button>
          </div>
        ) : asset.category === 'image' && imageUrl ? (
          <div className="flex flex-1 items-center justify-center overflow-auto bg-muted/20 p-6">
            <img
              src={imageUrl}
              alt={asset.fileName}
              style={{ transform: `scale(${imageZoom})`, transformOrigin: 'center' }}
              className="max-h-full max-w-full rounded border border-border object-contain transition-transform duration-150"
            />
          </div>
        ) : asset.category === 'pdf' && pdfBytes ? (
          <Suspense
            fallback={
              <div className="flex flex-1 items-center justify-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                <span>Loading offline PDF viewer…</span>
              </div>
            }
          >
            <LazyLocalPdfViewer
              assetId={asset.id}
              fileName={asset.fileName}
              bytes={pdfBytes}
            />
          </Suspense>
        ) : asset.category === 'text' && textContent !== null ? (
          <pre className="flex-1 overflow-auto whitespace-pre-wrap break-words bg-muted/15 p-6 font-mono text-xs leading-relaxed text-foreground">
            {textContent}
          </pre>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <File className="h-10 w-10 text-muted-foreground" aria-hidden="true" />
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">{asset.fileName}</p>
              <p className="text-xs text-muted-foreground">
                {formatBytes(asset.sizeBytes)} · {asset.mimeType}
              </p>
              <p className="max-w-md text-xs text-muted-foreground">
                Inline preview is not available for this file type. Open it with your system&apos;s default application.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void openAssetExternal(asset.id)}
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Open in Default App</span>
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
