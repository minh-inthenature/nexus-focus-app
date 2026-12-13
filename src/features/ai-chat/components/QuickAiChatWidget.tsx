import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type KeyboardEvent,
} from 'react';
import {
  AlertCircle,
  CalendarCheck2,
  ClipboardPaste,
  Compass,
  Eye,
  EyeOff,
  ImagePlus,
  Loader2,
  MessageSquarePlus,
  NotebookText,
  Pencil,
  Send,
  Settings,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { useFocusStore } from '@/features/focus/stores/useFocusStore';
import { useNotesStore } from '@/features/notes/stores/useNotesStore';
import {
  DEFAULT_GEMINI_MODEL,
  GEMINI_MODEL_OPTIONS,
  GeminiApiError,
  isPresetGeminiModel,
} from '@/services/geminiService';
import { cn } from '@/utils/cn';
import type { QuickChatConfig, QuickChatMessage } from '../types';
import { streamQuickChatCompletion } from '../utils/chatClient';
import {
  loadQuickChatConfig,
  saveQuickChatConfig,
} from '../utils/chatConfig';
import { resizeImageToDataUrl } from '../utils/imageResize';
import { QuickChatMarkdown } from './QuickChatMarkdown';

export interface QuickAiChatWidgetProps {
  readonly variant?: 'desktop' | 'mobile';
}

function getCurrentViewPrompt(pathname: string, hasOpenNote: boolean): string {
  if (pathname.startsWith('/notes') && hasOpenNote) {
    return 'Hãy đọc note đang mở hiện tại, tóm tắt nội dung chính, các điểm quan trọng và gợi ý các việc cần làm hoặc câu hỏi tiếp theo.';
  }
  if (pathname.startsWith('/notes')) {
    return 'Tôi đang ở trang Notes. Hãy tóm tắt nhanh tình trạng các ghi chú gần đây và gợi ý nên xem hoặc hoàn thiện ghi chú nào tiếp theo.';
  }
  if (pathname.startsWith('/tasks')) {
    return 'Tôi đang ở bảng Tasks/Kanban. Hãy phân tích các task hiện có, chỉ ra task quá hạn hoặc ưu tiên cao và đề xuất thứ tự xử lý hợp lý.';
  }
  if (pathname.startsWith('/habits')) {
    return 'Tôi đang ở trang Habits. Hãy kiểm tra tiến độ check-in hôm nay và nhắc tôi những thói quen còn lại cần hoàn thành.';
  }
  if (pathname.startsWith('/calendar')) {
    return 'Tôi đang ở trang Calendar. Hãy tổng hợp lịch trình và các đầu việc liên quan đến hôm nay để tôi sắp xếp thời gian hợp lý.';
  }
  if (pathname.startsWith('/skills')) {
    return 'Tôi đang ở trang Skills. Hãy xem tiến độ kỹ năng hiện tại và gợi ý bước học tập tiếp theo.';
  }
  return 'Hãy phân tích ngữ cảnh trang hiện tại của tôi trong Nexus và gợi ý những việc quan trọng nhất tôi nên làm tiếp theo.';
}

export function QuickAiChatWidget({
  variant = 'desktop',
}: QuickAiChatWidgetProps) {
  const { pathname } = useLocation();
  const focusStatus = useFocusStore((s) => s.status);
  const storeActiveNoteId = useNotesStore((s) =>
    s.activePane === 'right' && s.splitViewOpen && s.secondaryNoteId
      ? s.secondaryNoteId
      : s.activeNoteId,
  );
  const miniBarVisible =
    variant === 'desktop' &&
    !pathname.startsWith('/focus') &&
    (focusStatus === 'running' || focusStatus === 'paused');

  const routeNoteMatch = pathname.match(/^\/notes\/([^/?#]+)/);
  const routeNoteId = routeNoteMatch?.[1]
    ? decodeURIComponent(routeNoteMatch[1])
    : null;
  const activeNoteId = pathname.startsWith('/notes')
    ? (routeNoteId ?? storeActiveNoteId)
    : null;

  const routeSkillMatch = pathname.match(/^\/skills\/([^/?#]+)/);
  const activeSkillId = routeSkillMatch?.[1]
    ? decodeURIComponent(routeSkillMatch[1])
    : null;

  const [open, setOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showApiKey, setShowApiKey] = useState(false);
  const [config, setConfig] = useState<QuickChatConfig>(loadQuickChatConfig);
  const [customModelMode, setCustomModelMode] = useState<boolean>(() => {
    const trimmed = loadQuickChatConfig().model.trim();
    return Boolean(trimmed) && !isPresetGeminiModel(trimmed);
  });

  const [messages, setMessages] = useState<QuickChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [pendingImage, setPendingImage] = useState<string | null>(null);
  const [processingImage, setProcessingImage] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const apiKeyInputRef = useRef<HTMLInputElement | null>(null);
  const customModelInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const focusApiKeyInput = () => {
    setSettingsOpen(true);
    if (typeof window !== 'undefined') {
      window.requestAnimationFrame(() => {
        apiKeyInputRef.current?.focus();
      });
    }
  };

  useEffect(() => {
    if (!open) return;
    if (!config.apiKey.trim()) {
      setSettingsOpen(true);
      window.requestAnimationFrame(() => {
        apiKeyInputRef.current?.focus();
      });
    }
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [open, config.apiKey]);

  useEffect(() => {
    if (!open) return;
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, open, streaming]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const updateConfig = (patch: Partial<QuickChatConfig>) => {
    setConfig((prev) => {
      const next = { ...prev, ...patch };
      saveQuickChatConfig(next);
      return next;
    });
  };

  const handlePasteApiKey = async () => {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.readText) {
      setError('Clipboard read is unavailable. Paste directly into the API Key field.');
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim()) {
        updateConfig({ apiKey: text.trim() });
        setError(null);
      }
    } catch {
      setError('Clipboard permission denied. Paste directly into the API Key field.');
    }
  };

  const attachImageBlob = async (blob: Blob) => {
    setProcessingImage(true);
    setError(null);
    try {
      const dataUrl = await resizeImageToDataUrl(blob, 1280);
      setPendingImage(dataUrl);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to process selected image.',
      );
    } finally {
      setProcessingImage(false);
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;

    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          void attachImageBlob(file);
          return;
        }
      }
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Only image files can be attached.');
      return;
    }
    void attachImageBlob(file);
  };

  const handleNewChat = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setStreaming(false);
    setMessages([]);
    setPendingImage(null);
    setError(null);
  };

  const handleStopStreaming = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setStreaming(false);
  };

  const sendMessage = async (
    rawText: string,
    attachedImage: string | null = null,
    clearComposer = false,
  ) => {
    if (streaming || processingImage) return;

    const trimmedText = rawText.trim();
    if (!trimmedText && !attachedImage) return;

    if (!config.apiKey.trim()) {
      focusApiKeyInput();
      setError(
        'No Gemini API key saved yet. Paste your key from Google AI Studio (aistudio.google.com) in API Settings.',
      );
      return;
    }

    const userMessage: QuickChatMessage = {
      id: `user-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
      text: trimmedText,
      ...(attachedImage ? { imageDataUrl: attachedImage } : {}),
      createdAt: Date.now(),
    };

    const assistantId = `assistant-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const assistantPlaceholder: QuickChatMessage = {
      id: assistantId,
      role: 'assistant',
      text: '',
      createdAt: Date.now(),
    };

    const historyForRequest = [...messages, userMessage];
    setMessages([...historyForRequest, assistantPlaceholder]);
    if (clearComposer) {
      setInput('');
      setPendingImage(null);
    }
    setError(null);
    setStreaming(true);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      await streamQuickChatCompletion({
        config,
        messages: historyForRequest,
        contextOptions: {
          pathname,
          activeNoteId,
          activeSkillId,
        },
        signal: controller.signal,
        onDelta: (delta) => {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantId ? { ...m, text: m.text + delta } : m,
            ),
          );
        },
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      if (
        err instanceof GeminiApiError &&
        (err.code === 'INVALID_KEY' || err.code === 'MISSING_KEY')
      ) {
        focusApiKeyInput();
      }
      const message =
        err instanceof Error ? err.message : 'Unexpected error calling Gemini API.';
      setError(message);
      setMessages((prev) =>
        prev.filter((m) => !(m.id === assistantId && m.text.length === 0)),
      );
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setStreaming(false);
    }
  };

  const handleSend = async () => {
    await sendMessage(input, pendingImage, true);
  };

  const handleQuickAction = (promptText: string) => {
    void sendMessage(promptText, null, false);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const hasApiKey = Boolean(config.apiKey.trim());
  const trimmedModel = config.model.trim();
  const isCustomModelActive =
    customModelMode || (Boolean(trimmedModel) && !isPresetGeminiModel(trimmedModel));
  const fabBottomClass =
    variant === 'mobile'
      ? 'bottom-[calc(8.5rem+env(safe-area-inset-bottom))] right-4 z-40'
      : miniBarVisible
        ? 'bottom-[calc(5.25rem+env(safe-area-inset-bottom))] right-5 z-50'
        : 'bottom-[calc(1.25rem+env(safe-area-inset-bottom))] right-5 z-50';

  const panelBottomClass =
    variant === 'mobile'
      ? 'bottom-[calc(12rem+env(safe-area-inset-bottom))] right-4 z-50'
      : miniBarVisible
        ? 'bottom-[calc(8.75rem+env(safe-area-inset-bottom))] right-5 z-50'
        : 'bottom-[calc(4.75rem+env(safe-area-inset-bottom))] right-5 z-50';

  return (
    <>
      {open ? (
        <section
          aria-label="Quick AI Chat"
          data-testid="quick-ai-chat-panel"
          className={cn(
            'fixed flex h-[min(calc(100dvh-10rem),560px)] w-[min(calc(100vw-2rem),420px)] flex-col overflow-hidden rounded-2xl border border-border bg-card text-foreground shadow-2xl',
            panelBottomClass,
          )}
        >
          {/* Header */}
          <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-card/95 px-3.5 py-2.5">
            <div className="flex min-w-0 items-center gap-2">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h2 className="truncate text-xs font-semibold tracking-tight text-foreground">
                  Nexus AI
                </h2>
                <p className="truncate text-[10px] text-muted-foreground">
                  {trimmedModel || DEFAULT_GEMINI_MODEL}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleNewChat}
                title="New Chat"
                aria-label="New Chat"
                className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background/60 px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
              >
                <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>New</span>
              </button>

              <button
                type="button"
                onClick={() => setSettingsOpen((prev) => !prev)}
                aria-expanded={settingsOpen}
                aria-label="API Settings"
                title="API Settings"
                className={cn(
                  'flex h-7 w-7 items-center justify-center rounded-md border transition-colors cursor-pointer',
                  settingsOpen
                    ? 'border-primary/50 bg-primary/10 text-primary'
                    : 'border-transparent text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                <Settings className="h-3.5 w-3.5" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close Quick AI Chat"
                className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground cursor-pointer"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </header>

          {/* Inline API Settings */}
          {settingsOpen ? (
            <div className="shrink-0 space-y-2.5 border-b border-border bg-muted/35 px-3.5 py-3 text-xs">
              <div className="space-y-1">
                <label
                  htmlFor="quick-chat-api-key"
                  className="block text-[11px] font-medium text-muted-foreground"
                >
                  Gemini API Key
                </label>
                <div className="flex items-center gap-1.5">
                  <div className="relative flex-1">
                    <input
                      ref={apiKeyInputRef}
                      id="quick-chat-api-key"
                      type={showApiKey ? 'text' : 'password'}
                      value={config.apiKey}
                      onChange={(e) => {
                        updateConfig({ apiKey: e.target.value });
                        if (error) setError(null);
                      }}
                      placeholder="AIza..."
                      autoComplete="off"
                      spellCheck={false}
                      className="h-8 w-full rounded-lg border border-border bg-background pr-8 pl-2.5 font-mono text-[11px] text-foreground outline-none focus:border-primary"
                    />
                    <button
                      type="button"
                      onClick={() => setShowApiKey((prev) => !prev)}
                      aria-label={showApiKey ? 'Hide API key' : 'Show API key'}
                      className="absolute inset-y-0 right-1.5 flex items-center text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      {showApiKey ? (
                        <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </button>
                  </div>

                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-8 shrink-0 px-2 text-[11px]"
                    onClick={() => void handlePasteApiKey()}
                    title="Paste API key from clipboard"
                  >
                    <ClipboardPaste className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Paste</span>
                  </Button>
                </div>
                <p className="text-[10px] text-muted-foreground">
                  Stored locally in your browser (<code className="font-mono">nexus_gemini_api_key</code>). Get a key at{' '}
                  <a
                    href="https://aistudio.google.com/apikey"
                    target="_blank"
                    rel="noreferrer"
                    className="underline hover:text-foreground"
                  >
                    aistudio.google.com
                  </a>
                  .
                </p>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="quick-chat-model"
                  className="block text-[11px] font-medium text-muted-foreground"
                >
                  Gemini Model
                </label>
                <div className="flex items-center gap-1.5">
                  <select
                    id="quick-chat-model"
                    value={isCustomModelActive ? 'custom' : trimmedModel || DEFAULT_GEMINI_MODEL}
                    onChange={(e) => {
                      const nextVal = e.target.value;
                      if (nextVal === 'custom') {
                        setCustomModelMode(true);
                        if (typeof window !== 'undefined') {
                          window.requestAnimationFrame(() => {
                            customModelInputRef.current?.focus();
                          });
                        }
                        return;
                      }
                      setCustomModelMode(false);
                      updateConfig({ model: nextVal });
                    }}
                    className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-background px-2.5 text-[11px] text-foreground outline-none focus:border-primary"
                  >
                    {GEMINI_MODEL_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                    <option value="custom">Custom Model ID...</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      if (isCustomModelActive) {
                        setCustomModelMode(false);
                        if (!isPresetGeminiModel(trimmedModel)) {
                          updateConfig({ model: DEFAULT_GEMINI_MODEL });
                        }
                      } else {
                        setCustomModelMode(true);
                        if (typeof window !== 'undefined') {
                          window.requestAnimationFrame(() => {
                            customModelInputRef.current?.focus();
                          });
                        }
                      }
                    }}
                    aria-pressed={isCustomModelActive}
                    aria-label="Edit custom model ID"
                    title="Edit custom model ID"
                    className={cn(
                      'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors cursor-pointer',
                      isCustomModelActive
                        ? 'border-primary/60 bg-primary/10 text-primary'
                        : 'border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground',
                    )}
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
                {isCustomModelActive ? (
                  <input
                    ref={customModelInputRef}
                    id="quick-chat-custom-model"
                    type="text"
                    value={config.model}
                    onChange={(e) => updateConfig({ model: e.target.value })}
                    placeholder="e.g. gemini-3.8-flash-preview or gemma-4-27b-it"
                    aria-label="Custom Gemini model ID"
                    autoComplete="off"
                    spellCheck={false}
                    className="h-8 w-full rounded-lg border border-border bg-background px-2.5 font-mono text-[11px] text-foreground outline-none focus:border-primary"
                  />
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Missing API Key Prompt Banner */}
          {!hasApiKey ? (
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-500/25 bg-amber-500/10 px-3.5 py-2 text-[11px] text-amber-200">
              <span className="min-w-0 flex-1">
                No Gemini API key saved yet. Paste your <code className="font-mono">AIza...</code> key above to chat with your Nexus workspace.
              </span>
              {!settingsOpen ? (
                <button
                  type="button"
                  onClick={focusApiKeyInput}
                  className="shrink-0 rounded-md border border-amber-400/40 bg-amber-500/15 px-2 py-1 font-medium text-amber-100 hover:bg-amber-500/25 cursor-pointer"
                >
                  Set Key
                </button>
              ) : null}
            </div>
          ) : null}

          {/* Messages List */}
          <div className="flex-1 space-y-3 overflow-y-auto px-3.5 py-3">
            {messages.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center px-4 text-center">
                <div className="mb-2.5 flex h-10 w-10 items-center justify-center rounded-full border border-border bg-muted/40 text-primary">
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                </div>
                <p className="text-xs font-medium text-foreground">
                  Ask anything or paste an image
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Press <kbd className="rounded border border-border bg-muted px-1 py-0.5 font-mono text-[10px]">Ctrl+V</kbd> in the box below to attach screenshots directly from your clipboard.
                </p>
              </div>
            ) : (
              messages.map((msg) => {
                const isUser = msg.role === 'user';
                return (
                  <div
                    key={msg.id}
                    className={cn(
                      'flex flex-col',
                      isUser ? 'items-end' : 'items-start',
                    )}
                  >
                    <div
                      className={cn(
                        'max-w-[88%] rounded-2xl px-3 py-2 text-[13px]',
                        isUser
                          ? 'bg-primary text-primary-foreground'
                          : 'border border-border bg-muted/45 text-foreground',
                      )}
                    >
                      {msg.imageDataUrl ? (
                        <img
                          src={msg.imageDataUrl}
                          alt="Attached prompt image"
                          className="mb-2 max-h-44 w-auto rounded-lg border border-black/15 object-contain"
                        />
                      ) : null}
                      {isUser ? (
                        msg.text ? (
                          <p className="whitespace-pre-wrap break-words leading-relaxed">
                            {msg.text}
                          </p>
                        ) : null
                      ) : msg.text ? (
                        <QuickChatMarkdown content={msg.text} />
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                          <span>Thinking…</span>
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Inline Error Banner */}
          {error ? (
            <div
              role="alert"
              className="mx-3 mb-2 flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[11px] text-foreground"
            >
              <AlertCircle
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive"
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1 break-words">{error}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                aria-label="Dismiss error"
                className="shrink-0 text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : null}

          {/* Composer */}
          <div className="shrink-0 border-t border-border bg-card p-2.5">
            {/* One-Tap Quick Action Chips */}
            <div
              role="group"
              aria-label="Quick AI Actions"
              className="mb-2 flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              <button
                type="button"
                disabled={streaming || processingImage}
                onClick={() =>
                  handleQuickAction(
                    'Tóm tắt hôm nay: tổng hợp các task quan trọng hoặc đến hạn hôm nay, các habit còn lại chưa check-in, và đề xuất thứ tự ưu tiên làm việc cho hôm nay.',
                  )
                }
                title="Summarize Today"
                data-testid="quick-chip-summarize-today"
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border bg-muted/45 px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-primary disabled:opacity-40 cursor-pointer"
              >
                <CalendarCheck2 className="h-3 w-3 text-primary" aria-hidden="true" />
                <span>Tóm tắt hôm nay</span>
              </button>

              <button
                type="button"
                disabled={streaming || processingImage}
                onClick={() =>
                  handleQuickAction(
                    'Đọc qua các note cập nhật gần đây, tóm tắt những điểm chính và rút ra các việc cần làm (action items) còn rải rác.',
                  )
                }
                title="Scan Recent Notes"
                data-testid="quick-chip-scan-notes"
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border bg-muted/45 px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-primary disabled:opacity-40 cursor-pointer"
              >
                <NotebookText className="h-3 w-3 text-primary" aria-hidden="true" />
                <span>Đọc qua Note gần đây</span>
              </button>

              <button
                type="button"
                disabled={streaming || processingImage}
                onClick={() =>
                  handleQuickAction(
                    getCurrentViewPrompt(pathname, Boolean(activeNoteId)),
                  )
                }
                title="Ask About Current View"
                data-testid="quick-chip-current-view"
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border bg-muted/45 px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-primary disabled:opacity-40 cursor-pointer"
              >
                <Compass className="h-3 w-3 text-primary" aria-hidden="true" />
                <span>Hỏi về trang hiện tại</span>
              </button>
            </div>

            {pendingImage ? (
              <div className="mb-2 flex items-center gap-2">
                <div className="relative inline-block">
                  <img
                    src={pendingImage}
                    alt="Image preview"
                    className="h-14 w-14 rounded-lg border border-border object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => setPendingImage(null)}
                    aria-label="Remove attached image"
                    className="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full border border-border bg-card text-foreground shadow-sm hover:bg-destructive hover:text-destructive-foreground cursor-pointer"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
                <span className="text-[11px] text-muted-foreground">
                  Image ready (max 1280px)
                </span>
              </div>
            ) : null}

            <div className="flex items-end gap-1.5 rounded-xl border border-border bg-background p-1.5 focus-within:border-primary/60">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleFileChange}
                className="hidden"
                aria-hidden="true"
              />

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={processingImage || streaming}
                title="Attach image"
                aria-label="Attach image"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40 cursor-pointer"
              >
                {processingImage ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <ImagePlus className="h-4 w-4" aria-hidden="true" />
                )}
              </button>

              <textarea
                ref={textareaRef}
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onPaste={handlePaste}
                onKeyDown={handleKeyDown}
                placeholder="Ask Nexus AI… (Ctrl+V for image)"
                aria-label="Chat message"
                className="max-h-28 min-h-[32px] flex-1 resize-none bg-transparent py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
              />

              {streaming ? (
                <button
                  type="button"
                  onClick={handleStopStreaming}
                  aria-label="Stop response"
                  title="Stop response"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-destructive text-destructive-foreground transition-opacity hover:opacity-90 cursor-pointer"
                >
                  <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleSend()}
                  disabled={processingImage || (!input.trim() && !pendingImage)}
                  aria-label="Send message"
                  title="Send message"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-40 cursor-pointer"
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </section>
      ) : null}

      {/* Floating Action Button */}
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-label={open ? 'Close Quick AI Chat' : 'Open Quick AI Chat'}
        data-testid="quick-ai-chat-fab"
        className={cn(
          'fixed flex h-11 w-11 items-center justify-center rounded-full border border-border bg-primary text-primary-foreground shadow-lg transition-transform hover:scale-105 active:scale-95 cursor-pointer',
          fabBottomClass,
        )}
      >
        {open ? (
          <X className="h-5 w-5" aria-hidden="true" />
        ) : (
          <Sparkles className="h-5 w-5" aria-hidden="true" />
        )}
      </button>
    </>
  );
}
