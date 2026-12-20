import { useEffect, useState, type DragEvent } from 'react';
import {
  AlertTriangle,
  Archive,
  Box,
  File,
  FileSpreadsheet,
  FileText,
  HardDrive,
  Image as ImageIcon,
  MoreHorizontal,
} from 'lucide-react';
import { formatBytes } from '@/services/assets/storagePolicy';
import {
  useLocalAssetsStore,
  type LocalAssetRecord,
} from '@/stores/useLocalAssetsStore';
import { cn } from '@/utils/cn';
import type { FolderExplorerViewMode } from '@/features/notes/utils/folderExplorer';

export interface LocalAssetGridSectionProps {
  assets: readonly LocalAssetRecord[];
  viewMode: FolderExplorerViewMode;
  renamingAsset: { id: string; value: string } | null;
  onChangeRenameValue: (value: string) => void;
  onCommitRename: () => void;
  onCancelRename: () => void;
  onOpenViewer: (asset: LocalAssetRecord) => void;
  onOpenContextMenu: (
    event: React.MouseEvent<HTMLElement>,
    asset: LocalAssetRecord,
  ) => void;
}

function LocalAssetIcon({
  category,
  className,
}: {
  category: LocalAssetRecord['category'];
  className?: string;
}) {
  switch (category) {
    case 'image':
      return <ImageIcon className={cn('h-4 w-4 shrink-0', className)} aria-hidden="true" />;
    case 'pdf':
    case 'document':
    case 'text':
      return <FileText className={cn('h-4 w-4 shrink-0', className)} aria-hidden="true" />;
    case 'dataset':
      return <FileSpreadsheet className={cn('h-4 w-4 shrink-0', className)} aria-hidden="true" />;
    case 'archive':
      return <Archive className={cn('h-4 w-4 shrink-0', className)} aria-hidden="true" />;
    case 'model':
      return <Box className={cn('h-4 w-4 shrink-0', className)} aria-hidden="true" />;
    default:
      return <File className={cn('h-4 w-4 shrink-0', className)} aria-hidden="true" />;
  }
}

function LocalAssetThumbnail({ asset }: { asset: LocalAssetRecord }) {
  const getAssetObjectUrl = useLocalAssetsStore((s) => s.getAssetObjectUrl);
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (asset.category !== 'image' || asset.missing) {
      setUrl(null);
      return;
    }
    void getAssetObjectUrl(asset.id).then((resolved) => {
      if (active) setUrl(resolved);
    });
    return () => {
      active = false;
    };
  }, [asset.category, asset.id, asset.missing, getAssetObjectUrl]);

  if (!url) return null;
  return (
    <img
      src={url}
      alt={asset.fileName}
      loading="lazy"
      className="h-24 w-full rounded border border-border/70 bg-muted/20 object-cover"
    />
  );
}

function formatDateShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function LocalAssetGridSection({
  assets,
  viewMode,
  renamingAsset,
  onChangeRenameValue,
  onCommitRename,
  onCancelRename,
  onOpenViewer,
  onOpenContextMenu,
}: LocalAssetGridSectionProps) {
  if (assets.length === 0) return null;

  const handleDragStart = (
    event: DragEvent<HTMLElement>,
    asset: LocalAssetRecord,
  ) => {
    event.dataTransfer.setData('text/nexus-local-asset-id', asset.id);
    event.dataTransfer.effectAllowed = 'move';
  };

  return (
    <section aria-label="Local files" className="space-y-2.5">
      <div className="flex items-center gap-2">
        <h2 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
          Local Files
        </h2>
        <span className="text-[11px] text-muted-foreground/75">{assets.length}</span>
      </div>

      {viewMode === 'grid' ? (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
          {assets.map((asset) => {
            const isRenaming = renamingAsset?.id === asset.id;
            return (
              <div
                key={asset.id}
                role={isRenaming ? undefined : 'button'}
                tabIndex={isRenaming ? -1 : 0}
                draggable={!isRenaming}
                onDragStart={(e) => handleDragStart(e, asset)}
                onClick={() => {
                  if (!isRenaming) onOpenViewer(asset);
                }}
                onKeyDown={(e) => {
                  if (isRenaming) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onOpenViewer(asset);
                  }
                }}
                onContextMenu={(e) => {
                  if (!isRenaming) onOpenContextMenu(e, asset);
                }}
                className={cn(
                  'group flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-card/70 px-3 py-2.5 transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210] [.forest_&]:hover:bg-[#161E1B]',
                  !isRenaming && 'cursor-pointer',
                  asset.missing && 'border-amber-500/40',
                )}
              >
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <LocalAssetIcon
                      category={asset.category}
                      className="text-muted-foreground"
                    />
                    <span className="inline-flex items-center gap-1 rounded border border-border/80 bg-muted/50 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                      <HardDrive className="h-2.5 w-2.5" aria-hidden="true" />
                      <span>Local</span>
                    </span>
                    {asset.missing ? (
                      <AlertTriangle
                        className="h-3.5 w-3.5 shrink-0 text-amber-400"
                        aria-label="Missing local file"
                      />
                    ) : null}
                  </div>
                  {!isRenaming ? (
                    <button
                      type="button"
                      onClick={(e) => onOpenContextMenu(e, asset)}
                      aria-label={`Actions for ${asset.fileName}`}
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-background/60 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 cursor-pointer"
                    >
                      <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  ) : null}
                </div>

                {asset.category === 'image' && !asset.missing ? (
                  <LocalAssetThumbnail asset={asset} />
                ) : null}

                {isRenaming ? (
                  <input
                    type="text"
                    value={renamingAsset.value}
                    onChange={(e) => onChangeRenameValue(e.target.value)}
                    onClick={(e) => e.stopPropagation()}
                    onBlur={onCommitRename}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        onCommitRename();
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        onCancelRename();
                      }
                    }}
                    autoFocus
                    aria-label="Rename local file"
                    className="h-6 w-full rounded border border-ring bg-background px-1.5 text-sm text-foreground focus:outline-none"
                  />
                ) : (
                  <div className="min-w-0">
                    <p
                      title={asset.fileName}
                      className="truncate text-sm font-medium text-foreground"
                    >
                      {asset.fileName}
                    </p>
                    <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                      {formatBytes(asset.sizeBytes)} · {formatDateShort(asset.updatedAt)}
                    </p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card/50 [.forest_&]:divide-[#1E2623] [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210]">
          {assets.map((asset) => {
            const isRenaming = renamingAsset?.id === asset.id;
            return (
              <div
                key={asset.id}
                role={isRenaming ? undefined : 'button'}
                tabIndex={isRenaming ? -1 : 0}
                draggable={!isRenaming}
                onDragStart={(e) => handleDragStart(e, asset)}
                onClick={() => {
                  if (!isRenaming) onOpenViewer(asset);
                }}
                onKeyDown={(e) => {
                  if (isRenaming) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onOpenViewer(asset);
                  }
                }}
                onContextMenu={(e) => {
                  if (!isRenaming) onOpenContextMenu(e, asset);
                }}
                className={cn(
                  'group flex min-w-0 items-center justify-between gap-3 px-3 py-2 transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring [.forest_&]:hover:bg-[#161E1B]',
                  !isRenaming && 'cursor-pointer',
                )}
              >
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <LocalAssetIcon
                    category={asset.category}
                    className="text-muted-foreground"
                  />
                  {isRenaming ? (
                    <input
                      type="text"
                      value={renamingAsset.value}
                      onChange={(e) => onChangeRenameValue(e.target.value)}
                      onClick={(e) => e.stopPropagation()}
                      onBlur={onCommitRename}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          onCommitRename();
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          onCancelRename();
                        }
                      }}
                      autoFocus
                      aria-label="Rename local file"
                      className="h-6 min-w-0 flex-1 rounded border border-ring bg-background px-1.5 text-sm text-foreground focus:outline-none"
                    />
                  ) : (
                    <span
                      title={asset.fileName}
                      className="truncate text-sm font-medium text-foreground"
                    >
                      {asset.fileName}
                    </span>
                  )}
                  {asset.missing ? (
                    <AlertTriangle
                      className="h-3.5 w-3.5 shrink-0 text-amber-400"
                      aria-label="Missing local file"
                    />
                  ) : null}
                </div>

                <div className="flex shrink-0 items-center gap-3">
                  <span className="hidden items-center gap-1 rounded border border-border/80 bg-muted/50 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground sm:inline-flex">
                    <HardDrive className="h-2.5 w-2.5" aria-hidden="true" />
                    <span>Local</span>
                  </span>
                  <span className="hidden w-16 text-right text-xs text-muted-foreground sm:inline">
                    {formatBytes(asset.sizeBytes)}
                  </span>
                  <span className="hidden w-16 text-right text-xs text-muted-foreground/80 md:inline">
                    {formatDateShort(asset.updatedAt)}
                  </span>
                  {!isRenaming ? (
                    <button
                      type="button"
                      onClick={(e) => onOpenContextMenu(e, asset)}
                      aria-label={`Actions for ${asset.fileName}`}
                      className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-background/60 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 cursor-pointer"
                    >
                      <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
