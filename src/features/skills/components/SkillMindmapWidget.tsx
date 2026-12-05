import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Excalidraw } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import { Check, Maximize2, Network } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  computeCanvasChangeSignature,
  normalizeCanvasBgForTheme,
  type CanvasSceneData,
} from '@/features/notes/utils/canvasNote';
import { useTheme } from '@/hooks/useTheme';

export interface SkillMindmapWidgetProps {
  readonly skillId: string;
  readonly skillName: string;
  readonly mindmapData?: Record<string, unknown> | null;
  readonly onSaveMindmap: (
    nextData: Record<string, unknown>,
  ) => Promise<void> | void;
}

const SAVE_DEBOUNCE_MS = 500;

function extractMindmapScene(
  data: Record<string, unknown> | null | undefined,
  isDark: boolean,
): CanvasSceneData {
  const defaultBg = isDark ? 'transparent' : '#ffffff';
  if (!data || typeof data !== 'object') {
    return {
      type: 'excalidraw',
      version: 2,
      elements: [],
      appState: { viewBackgroundColor: defaultBg },
      files: {},
    };
  }

  const elements = Array.isArray(data.elements)
    ? (data.elements as Record<string, unknown>[])
    : [];
  const rawAppState =
    data.appState && typeof data.appState === 'object'
      ? (data.appState as Record<string, unknown>)
      : {};
  const files =
    data.files && typeof data.files === 'object'
      ? (data.files as Record<string, unknown>)
      : {};

  return {
    type: 'excalidraw',
    version: 2,
    elements,
    appState: {
      viewBackgroundColor: normalizeCanvasBgForTheme(
        rawAppState.viewBackgroundColor,
        isDark,
      ),
    },
    files,
  };
}

function buildMindmapPayload(
  elements: readonly Record<string, unknown>[],
  appState: Record<string, unknown>,
  files: Record<string, unknown>,
  isDark: boolean,
): Record<string, unknown> {
  const normalizedBg = normalizeCanvasBgForTheme(
    appState.viewBackgroundColor,
    isDark,
  );

  return {
    type: 'excalidraw',
    version: 2,
    elements: elements.filter((el) => !el.isDeleted),
    appState: {
      viewBackgroundColor: normalizedBg,
    },
    files: files ?? {},
  };
}

/**
 * Course mindmap and architecture diagram card powered by Excalidraw.
 * Renders an interactive `h-56` mini-canvas with 500ms debounced persistence
 * and an expandable fullscreen modal workspace.
 */
export function SkillMindmapWidget({
  skillId,
  skillName,
  mindmapData,
  onSaveMindmap,
}: SkillMindmapWidgetProps) {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme !== 'light';

  const [expanded, setExpanded] = useState(false);
  const [previewRevision, setPreviewRevision] = useState(0);
  const [saving, setSaving] = useState(false);

  const onSaveRef = useRef(onSaveMindmap);
  onSaveRef.current = onSaveMindmap;

  const saveTimerRef = useRef<number | null>(null);
  const latestPayloadRef = useRef<Record<string, unknown> | null>(null);

  const initialScene = useMemo(
    () => extractMindmapScene(mindmapData, isDark),
    // Reseed when switching skills, toggling modal back, or changing theme
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [skillId, previewRevision, isDark],
  );

  const [elementCount, setElementCount] = useState<number>(
    () => initialScene.elements.filter((el) => !el.isDeleted).length,
  );

  const lastSigRef = useRef<string>(
    computeCanvasChangeSignature(
      initialScene.elements,
      initialScene.appState,
      initialScene.files,
    ),
  );

  useEffect(() => {
    const parsed = extractMindmapScene(mindmapData, isDark);
    const activeCount = parsed.elements.filter((el) => !el.isDeleted).length;
    setElementCount(activeCount);
    lastSigRef.current = computeCanvasChangeSignature(
      parsed.elements,
      parsed.appState,
      parsed.files,
    );
    latestPayloadRef.current = null;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    // Reset tracker on skill switch
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skillId]);

  const flushPendingMindmapSave = useCallback(async () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = latestPayloadRef.current;
    if (!pending) return;
    latestPayloadRef.current = null;
    setSaving(true);
    try {
      await onSaveRef.current(pending);
    } finally {
      setSaving(false);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, []);

  const handleSceneChange = useCallback(
    (
      elements: readonly Record<string, unknown>[],
      appState: Record<string, unknown>,
      files: Record<string, unknown>,
    ) => {
      const normalizedBg = normalizeCanvasBgForTheme(
        appState.viewBackgroundColor,
        isDark,
      );

      const sig = computeCanvasChangeSignature(
        elements,
        { viewBackgroundColor: normalizedBg },
        files,
      );
      if (sig === lastSigRef.current) return;
      lastSigRef.current = sig;

      const activeCount = elements.filter((el) => !el.isDeleted).length;
      setElementCount(activeCount);

      latestPayloadRef.current = buildMindmapPayload(
        elements,
        appState,
        files,
        isDark,
      );

      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        void flushPendingMindmapSave();
      }, SAVE_DEBOUNCE_MS);
    },
    [flushPendingMindmapSave, isDark],
  );

  const handleOpenExpanded = () => {
    setExpanded(true);
  };

  const handleCloseExpanded = () => {
    void flushPendingMindmapSave().then(() => {
      setExpanded(false);
      setPreviewRevision((prev) => prev + 1);
    });
  };

  const miniInitialData = useMemo(() => {
    const source = extractMindmapScene(
      latestPayloadRef.current ?? mindmapData,
      isDark,
    );
    return {
      elements: source.elements as never,
      appState: {
        ...source.appState,
        viewBackgroundColor: normalizeCanvasBgForTheme(
          source.appState.viewBackgroundColor,
          isDark,
        ),
        theme: isDark ? ('dark' as const) : ('light' as const),
      },
      files: source.files as never,
    };
    // Only reseed mini-canvas when skill, theme, or modal close revision changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skillId, isDark, previewRevision]);

  const modalInitialData = useMemo(() => {
    const source = extractMindmapScene(
      latestPayloadRef.current ?? mindmapData,
      isDark,
    );
    return {
      elements: source.elements as never,
      appState: {
        ...source.appState,
        viewBackgroundColor: normalizeCanvasBgForTheme(
          source.appState.viewBackgroundColor,
          isDark,
        ),
        theme: isDark ? ('dark' as const) : ('light' as const),
      },
      files: source.files as never,
    };
    // Seed modal cleanly when opened
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded, skillId, isDark]);

  return (
    <>
      <section
        data-testid="skill-mindmap-card"
        className="rounded-xl border border-border bg-card p-4 [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#0D1210]"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <Network
              className="h-3.5 w-3.5 shrink-0 text-[#6E9E88]"
              aria-hidden="true"
            />
            <h2 className="truncate text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Mindmap &amp; Architecture
            </h2>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {saving ? (
              <span className="text-[10px] text-muted-foreground">
                Saving…
              </span>
            ) : elementCount > 0 ? (
              <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] tabular-nums text-muted-foreground">
                {elementCount}
              </span>
            ) : null}

            <button
              type="button"
              onClick={handleOpenExpanded}
              data-testid="skill-mindmap-expand-btn"
              aria-label={`Expand ${skillName} mindmap`}
              title="Open fullscreen architecture workspace"
              className="inline-flex h-6 items-center gap-1 rounded-md border border-border bg-background px-2 text-[11px] font-medium text-foreground transition-colors hover:bg-accent cursor-pointer [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#111614] [.forest_&]:hover:bg-[#18201D]"
            >
              <Maximize2 className="h-3 w-3 text-[#6E9E88]" aria-hidden="true" />
              <span>Expand</span>
            </button>
          </div>
        </div>

        <div
          data-testid="skill-mindmap-mini-canvas"
          className="nexus-excalidraw nexus-excalidraw-mini relative mt-3 h-56 w-full overflow-hidden rounded-lg border border-border/70 bg-background [.forest_&]:border-[#1E2623] [.forest_&]:bg-[#111614]"
        >
          {!expanded ? (
            <Excalidraw
              key={`mini-${skillId}-${previewRevision}`}
              theme={isDark ? 'dark' : 'light'}
              zenModeEnabled
              initialData={miniInitialData as never}
              onChange={handleSceneChange as never}
              UIOptions={{
                canvasActions: {
                  loadScene: false,
                  export: false,
                  saveAsImage: false,
                  clearCanvas: false,
                  changeViewBackgroundColor: false,
                  toggleTheme: false,
                },
              }}
            />
          ) : (
            <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
              Editing in expanded workspace…
            </div>
          )}

          {elementCount === 0 && !expanded ? (
            <div className="pointer-events-none absolute inset-x-3 bottom-2 flex justify-center">
              <span className="rounded-full border border-[#1E2623] bg-[#0D1210]/85 px-2.5 py-0.5 text-[10px] text-[#7E8B85]">
                Draw here or click Expand for full workspace
              </span>
            </div>
          ) : null}
        </div>
      </section>

      <Dialog
        open={expanded}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            handleCloseExpanded();
          }
        }}
      >
        <DialogContent
          aria-label={`${skillName} Mindmap & Architecture`}
          className="flex h-[90dvh] w-[96vw] max-w-[1260px] flex-col gap-0 overflow-hidden border-[#1E2623] bg-[#0D1210] p-0 md:h-[86vh] md:w-[92vw]"
        >
          <div className="flex shrink-0 items-center justify-between border-b border-[#1E2623] bg-[#0D1210] px-4 py-2.5 pr-12">
            <div className="flex min-w-0 items-center gap-2">
              <Network
                className="h-4 w-4 shrink-0 text-[#6E9E88]"
                aria-hidden="true"
              />
              <DialogTitle className="truncate text-sm font-semibold text-[#E4E8E6]">
                {skillName} — Mindmap &amp; Architecture
              </DialogTitle>
              <span className="shrink-0 rounded border border-[#1E2623] bg-[#111614] px-1.5 py-0.5 font-mono text-[10px] text-[#7E8B85]">
                {elementCount} {elementCount === 1 ? 'element' : 'elements'}
              </span>
            </div>
            <DialogDescription className="sr-only">
              Draw diagrams, course architecture nodes, and connectors in Excalidraw.
            </DialogDescription>
            <Button
              type="button"
              size="sm"
              onClick={handleCloseExpanded}
              data-testid="skill-mindmap-done-btn"
              className="bg-[#6E9E88] text-[#0D1210] hover:bg-[#7DB098]"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Done</span>
            </Button>
          </div>

          <div className="nexus-excalidraw min-h-0 flex-1 overflow-hidden bg-[#111614]">
            <Excalidraw
              key={`modal-${skillId}`}
              theme={isDark ? 'dark' : 'light'}
              initialData={modalInitialData as never}
              onChange={handleSceneChange as never}
              UIOptions={{
                canvasActions: {
                  loadScene: true,
                  export: { saveFileToDisk: true },
                  saveAsImage: true,
                  clearCanvas: true,
                  changeViewBackgroundColor: true,
                  toggleTheme: false,
                },
              }}
            />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
