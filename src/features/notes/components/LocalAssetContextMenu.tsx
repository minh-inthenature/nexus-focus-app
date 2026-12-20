import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Copy,
  ExternalLink,
  Eye,
  Folder,
  FolderInput,
  Link2,
  Pencil,
  Trash2,
} from 'lucide-react';
import { buildFolderPathMap, type FolderRecord } from '@/services';
import type { LocalAssetRecord } from '@/stores/useLocalAssetsStore';

export interface LocalAssetContextMenuState {
  asset: LocalAssetRecord;
  x: number;
  y: number;
}

export interface LocalAssetContextMenuProps {
  menu: LocalAssetContextMenuState | null;
  folders: readonly FolderRecord[];
  onClose: () => void;
  onPreview: (asset: LocalAssetRecord) => void;
  onOpenExternal: (asset: LocalAssetRecord) => Promise<unknown> | void;
  onRename: (asset: LocalAssetRecord) => void;
  onMoveToFolder: (
    asset: LocalAssetRecord,
    folderId: string | null,
  ) => Promise<unknown> | void;
  onCopyLink: (asset: LocalAssetRecord) => void;
  onRelink: (asset: LocalAssetRecord) => Promise<unknown> | void;
  onDelete: (asset: LocalAssetRecord) => Promise<unknown> | void;
}

const VIEWPORT_PADDING = 8;

export function LocalAssetContextMenu({
  menu,
  folders,
  onClose,
  onPreview,
  onOpenExternal,
  onRename,
  onMoveToFolder,
  onCopyLink,
  onRelink,
  onDelete,
}: LocalAssetContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [view, setView] = useState<'actions' | 'move' | 'confirm-delete'>('actions');
  const [coords, setCoords] = useState({ left: 0, top: 0 });

  useEffect(() => {
    if (!menu) return;
    setView('actions');
    setCoords({ left: menu.x, top: menu.y });
  }, [menu]);

  useLayoutEffect(() => {
    if (!menu || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const maxLeft = Math.max(VIEWPORT_PADDING, window.innerWidth - rect.width - VIEWPORT_PADDING);
    const maxTop = Math.max(VIEWPORT_PADDING, window.innerHeight - rect.height - VIEWPORT_PADDING);
    setCoords({
      left: Math.min(Math.max(VIEWPORT_PADDING, menu.x), maxLeft),
      top: Math.min(Math.max(VIEWPORT_PADDING, menu.y), maxTop),
    });
  }, [menu, view]);

  useEffect(() => {
    if (!menu) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    const handleScroll = () => onClose();
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [menu, onClose]);

  const sortedFolders = useMemo(() => {
    const pathMap = buildFolderPathMap(folders);
    return [...folders]
      .filter((f) => !f.deletedAt)
      .map((folder) => ({ folder, path: pathMap.get(folder.id) ?? folder.name }))
      .sort((a, b) => a.path.localeCompare(b.path, undefined, { sensitivity: 'base' }));
  }, [folders]);

  if (!menu) return null;
  const { asset } = menu;

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={`Actions for ${asset.fileName}`}
      style={{ left: `${coords.left}px`, top: `${coords.top}px` }}
      onContextMenu={(e) => e.preventDefault()}
      className="fixed z-[90] w-56 rounded-lg border border-[#1E2623] bg-[#0D1210] p-1.5 text-[13px] text-[#E4E8E6] shadow-[0_12px_32px_rgba(0,0,0,0.55)] select-none"
    >
      {view === 'actions' ? (
        <div className="space-y-0.5">
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClose();
              onPreview(asset);
            }}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left hover:bg-white/[0.06] cursor-pointer"
          >
            <Eye className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]" aria-hidden="true" />
            <span>Preview</span>
          </button>
          {!asset.missing ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onClose();
                void onOpenExternal(asset);
              }}
              className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left hover:bg-white/[0.06] cursor-pointer"
            >
              <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]" aria-hidden="true" />
              <span>Open in default app</span>
            </button>
          ) : null}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClose();
              onCopyLink(asset);
            }}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left hover:bg-white/[0.06] cursor-pointer"
          >
            <Copy className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]" aria-hidden="true" />
            <span>Copy asset link</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClose();
              onRename(asset);
            }}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left hover:bg-white/[0.06] cursor-pointer"
          >
            <Pencil className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]" aria-hidden="true" />
            <span>Rename</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => setView('move')}
            className="flex w-full items-center justify-between gap-2.5 rounded-md px-2.5 py-1.5 text-left hover:bg-white/[0.06] cursor-pointer"
          >
            <span className="flex items-center gap-2.5">
              <FolderInput className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]" aria-hidden="true" />
              <span>Move to folder</span>
            </span>
            <ChevronRight className="h-3.5 w-3.5 text-[#8E9B95]" aria-hidden="true" />
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onClose();
              void onRelink(asset);
            }}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left hover:bg-white/[0.06] cursor-pointer"
          >
            <Link2 className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]" aria-hidden="true" />
            <span>Relink file</span>
          </button>
          <div className="my-1 border-t border-white/[0.08]" />
          <button
            type="button"
            role="menuitem"
            onClick={() => setView('confirm-delete')}
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-rose-400 hover:bg-rose-500/10 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Delete local file</span>
          </button>
        </div>
      ) : view === 'move' ? (
        <div className="space-y-0.5">
          <button
            type="button"
            onClick={() => setView('actions')}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-[#8E9B95] hover:bg-white/[0.06] cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back</span>
          </button>
          <div className="max-h-56 overflow-y-auto pt-0.5">
            <button
              type="button"
              onClick={() => {
                onClose();
                void onMoveToFolder(asset, null);
              }}
              className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left hover:bg-white/[0.06] cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Folder className="h-3.5 w-3.5 text-[#8E9B95]" aria-hidden="true" />
                <span>Vault (Root)</span>
              </span>
              {asset.folderId === null ? (
                <Check className="h-3.5 w-3.5 text-[#6E9E88]" aria-hidden="true" />
              ) : null}
            </button>
            {sortedFolders.map(({ folder, path }) => (
              <button
                key={folder.id}
                type="button"
                onClick={() => {
                  onClose();
                  void onMoveToFolder(asset, folder.id);
                }}
                className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left hover:bg-white/[0.06] cursor-pointer"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Folder className="h-3.5 w-3.5 shrink-0 text-[#8E9B95]" aria-hidden="true" />
                  <span className="truncate">{path}</span>
                </span>
                {asset.folderId === folder.id ? (
                  <Check className="h-3.5 w-3.5 shrink-0 text-[#6E9E88]" aria-hidden="true" />
                ) : null}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-2 p-1.5">
          <p className="text-xs leading-relaxed text-[#C7D0CC]">
            Delete &ldquo;{asset.fileName}&rdquo; from your local asset library and disk?
          </p>
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setView('actions')}
              className="rounded px-2.5 py-1 text-xs text-[#C7D0CC] hover:bg-white/[0.06] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                void onDelete(asset);
              }}
              className="rounded bg-rose-500/20 px-2.5 py-1 text-xs font-medium text-rose-300 hover:bg-rose-500/30 cursor-pointer"
            >
              Delete
            </button>
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}
