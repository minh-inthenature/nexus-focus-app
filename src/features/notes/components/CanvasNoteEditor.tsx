import { useCallback, useEffect, useMemo, useRef } from 'react';
import { Excalidraw } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import {
  computeCanvasChangeSignature,
  normalizeCanvasBgForTheme,
  parseCanvasScene,
  serializeCanvasScene,
} from '@/features/notes/utils/canvasNote';
import { useTheme } from '@/hooks/useTheme';

export interface CanvasNoteEditorProps {
  noteId: string;
  value: string;
  onChange: (serializedJson: string) => void;
}

/**
 * Full-area Excalidraw editor for dedicated `canvas` notes.
 * Matches Nexus's dark surface (`#141414`), hides noisy chrome, and avoids
 * spurious autosaves on mount or viewport pan/zoom.
 */
export function CanvasNoteEditor({
  noteId,
  value,
  onChange,
}: CanvasNoteEditorProps) {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme !== 'light';

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const valueRef = useRef(value);
  valueRef.current = value;

  const initialScene = useMemo(
    () => parseCanvasScene(valueRef.current),
    // Parse once per noteId to avoid re-running JSON.parse on every canvas edit
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [noteId],
  );
  const lastSigRef = useRef<string>(
    computeCanvasChangeSignature(
      initialScene.elements,
      { viewBackgroundColor: initialScene.appState.viewBackgroundColor ?? '#141414' },
      initialScene.files,
    ),
  );

  // Reset signature tracker when switching notes
  useEffect(() => {
    lastSigRef.current = computeCanvasChangeSignature(
      initialScene.elements,
      { viewBackgroundColor: initialScene.appState.viewBackgroundColor ?? '#141414' },
      initialScene.files,
    );
  }, [initialScene]);

  const initialData = useMemo(
    () => ({
      elements: initialScene.elements as never,
      appState: {
        ...initialScene.appState,
        viewBackgroundColor: normalizeCanvasBgForTheme(
          initialScene.appState.viewBackgroundColor,
          isDark,
        ),
        theme: isDark ? ('dark' as const) : ('light' as const),
      },
      files: initialScene.files as never,
    }),
    [initialScene],
  );

  const handleSceneChange = useCallback(
    (
      elements: readonly Record<string, unknown>[],
      appState: Record<string, unknown>,
      files: Record<string, unknown>,
    ) => {
      const normalizedBg =
        appState.viewBackgroundColor === 'transparent' ||
        !appState.viewBackgroundColor
          ? '#141414'
          : appState.viewBackgroundColor;

      const sig = computeCanvasChangeSignature(
        elements,
        { viewBackgroundColor: normalizedBg },
        files,
      );
      if (sig === lastSigRef.current) return;
      lastSigRef.current = sig;

      const serialized = serializeCanvasScene({
        elements,
        appState: {
          ...appState,
          viewBackgroundColor: normalizedBg,
        },
        files,
      });
      onChangeRef.current(serialized);
    },
    [],
  );

  return (
    <div
      data-testid="canvas-note-editor"
      className="nexus-excalidraw relative h-full min-h-[320px] w-full flex-1 overflow-hidden bg-background md:min-h-[540px] [.dark_&]:bg-[#141414]"
    >
      <Excalidraw
        key={noteId}
        theme={isDark ? 'dark' : 'light'}
        initialData={initialData as never}
        onChange={handleSceneChange as never}
        UIOptions={{
          canvasActions: {
            loadScene: false,
            export: false,
            saveAsImage: true,
            clearCanvas: true,
            changeViewBackgroundColor: true,
            toggleTheme: false,
          },
        }}
      />
    </div>
  );
}
