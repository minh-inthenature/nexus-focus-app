import {
  lazy,
  Suspense,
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
  ListTodo,
  Loader2,
  MessageSquarePlus,
  NotebookText,
  Pencil,
  Send,
  Settings,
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
  parseTaskPlanFromMessage,
} from '@/services/geminiService';
import { useAppStore } from '@/stores/useAppStore';
import { useAuthStore } from '@/stores/useAuthStore';
import { cn } from '@/utils/cn';
import type { QuickChatConfig, QuickChatMessage } from '../types';
import { streamQuickChatCompletion } from '../utils/chatClient';
import {
  loadQuickChatConfig,
  saveQuickChatConfig,
} from '../utils/chatConfig';
import { resizeImageToDataUrl } from '../utils/imageResize';
import { AgentActionCard } from './AgentActionCard';
import { AndromedaIcon } from './AndromedaIcon';
import { TaskPlanCard } from './TaskPlanCard';

const QuickChatMarkdown = lazy(() =>
  import('./QuickChatMarkdown').then(({ QuickChatMarkdown }) => ({
    default: QuickChatMarkdown,
  })),
);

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

function getTaskPlannerPrompt(pathname: string, hasOpenNote: boolean): string {
  if (pathname.startsWith('/notes') && hasOpenNote) {
    return 'Lên kế hoạch Task cụ thể từ note đang mở hiện tại (chia nhỏ thành các task rõ ràng kèm hạn hoàn thành và mức ưu tiên phù hợp).';
  }
  return 'Lên kế hoạch danh sách Task ưu tiên cho hôm nay dựa trên các đầu việc còn dở, lịch trình và ghi chú gần đây của tôi.';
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
  const [toolActivity, setToolActivity] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pendingAiPrompt = useAppStore((s) => s.pendingAiPrompt);
  const clearPendingAiPrompt = useAppStore((s) => s.clearPendingAiPrompt);
  const userId = useAuthStore((s) => s.session?.user.id);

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

  // Auto-expand composer textarea smoothly up to 112px
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  }, [input, open]);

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
    setToolActivity(null);
    setMessages([]);
    setPendingImage(null);
    setError(null);
  };

  const handleStopStreaming = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setStreaming(false);
    setToolActivity(null);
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
    setToolActivity(null);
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
        userId,
        signal: controller.signal,
        onToolActivity: (label) => setToolActivity(label),
        onActions: (actions) => {
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, actions } : m)),
          );
        },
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
        prev.filter(
          (m) =>
            !(
              m.id === assistantId &&
              m.text.length === 0 &&
              (!m.actions || m.actions.length === 0)
            ),
        ),
      );
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
        setToolActivity(null);
        setStreaming(false);
      }
    }
  };

  useEffect(() => {
    if (!pendingAiPrompt || streaming) return;
    const promptToRun = pendingAiPrompt.prompt;
    clearPendingAiPrompt();
    setOpen(true);
    void sendMessage(promptToRun, null, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAiPrompt, streaming]);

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
  const activeModelDisplay = trimmedModel || DEFAULT_GEMINI_MODEL;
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
          aria-label="Nexus AI Chat"
          data-testid="quick-ai-chat-panel"
          className={cn(
            'fixed flex h-[min(72vh,600px)] w-[min(calc(100vw-2rem),430px)] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#121514]/92 text-foreground shadow-[0_24px_64px_rgba(0,0,0,0.65)] backdrop-blur-xl',
            panelBottomClass,
          )}
        >
          {/* Streamlined Header */}
          <header className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-[#121514]/70 px-4 py-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#e07a5f]/25 bg-[#e07a5f]/15 text-[#e07a5f]">
                <AndromedaIcon className="h-4 w-4" />
              </div>
              <div className="flex min-w-0 items-center gap-2">
                <h2 className="truncate text-xs font-semibold tracking-tight text-foreground">
                  Nexus AI
                </h2>
                <button
                  type="button"
                  onClick={() => setSettingsOpen((prev) => !prev)}
                  title="Change Gemini model or API key"
                  className="max-w-[148px] truncate rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] text-muted-foreground transition-colors hover:border-[#e07a5f]/40 hover:text-foreground cursor-pointer"
                >
                  {activeModelDisplay}
                </button>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={handleNewChat}
                title="New Chat"
                aria-label="New Chat"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-white/[0.07] hover:text-foreground cursor-pointer"
              >
                <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => setSettingsOpen((prev) => !prev)}
                aria-expanded={settingsOpen}
                aria-label="API Settings"
                title="API Settings"
                className={cn(
                  'flex h-7 w-7 items-center justify-center rounded-lg border transition-colors cursor-pointer',
                  settingsOpen
                    ? 'border-[#e07a5f]/45 bg-[#e07a5f]/15 text-[#e07a5f]'
                    : 'border-transparent text-muted-foreground hover:bg-white/[0.07] hover:text-foreground',
                )}
              >
                <Settings className="h-3.5 w-3.5" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close Nexus AI Chat"
                title="Close"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-white/[0.07] hover:text-foreground cursor-pointer"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </header>

          {/* Collapsible API Key & Model Settings */}
          {settingsOpen ? (
            <div className="shrink-0 space-y-2.5 border-b border-white/10 bg-white/[0.025] px-4 py-3 text-xs">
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
                      className="h-8 w-full rounded-lg border border-white/10 bg-[#0c0e0d] pr-8 pl-2.5 font-mono text-[11px] text-foreground outline-none transition-colors focus:border-[#e07a5f]/70"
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
                    className="h-8 shrink-0 border-white/10 bg-[#0c0e0d] px-2.5 text-[11px] hover:bg-white/[0.06]"
                    onClick={() => void handlePasteApiKey()}
                    title="Paste API key from clipboard"
                  >
                    <ClipboardPaste className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Paste</span>
                  </Button>
                </div>
                <p className="text-[10px] text-muted-foreground">
                  Stored locally (<code className="font-mono">nexus_gemini_api_key</code>). Get a key at{' '}
                  <a
                    href="https://aistudio.google.com/apikey"
                    target="_blank"
                    rel="noreferrer"
                    className="text-[#e07a5f] underline-offset-2 hover:underline"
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
                    value={
                      isCustomModelActive
                        ? 'custom'
                        : trimmedModel || DEFAULT_GEMINI_MODEL
                    }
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
                    className="h-8 min-w-0 flex-1 rounded-lg border border-white/10 bg-[#0c0e0d] px-2.5 text-[11px] text-foreground outline-none transition-colors focus:border-[#e07a5f]/70"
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
                        ? 'border-[#e07a5f]/55 bg-[#e07a5f]/15 text-[#e07a5f]'
                        : 'border-white/10 bg-[#0c0e0d] text-muted-foreground hover:bg-white/[0.06] hover:text-foreground',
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
                    className="h-8 w-full rounded-lg border border-white/10 bg-[#0c0e0d] px-2.5 font-mono text-[11px] text-foreground outline-none transition-colors focus:border-[#e07a5f]/70"
                  />
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Missing API Key Prompt Banner */}
          {!hasApiKey ? (
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-500/20 bg-amber-500/10 px-4 py-2 text-[11px] text-amber-200">
              <span className="min-w-0 flex-1">
                No Gemini API key saved yet. Paste your <code className="font-mono">AIza...</code> key above to start.
              </span>
              {!settingsOpen ? (
                <button
                  type="button"
                  onClick={focusApiKeyInput}
                  className="shrink-0 rounded-md border border-amber-400/35 bg-amber-500/15 px-2 py-1 font-medium text-amber-100 hover:bg-amber-500/25 cursor-pointer"
                >
                  Set Key
                </button>
              ) : null}
            </div>
          ) : null}

          {/* Messages List */}
          <div className="flex-1 space-y-3.5 overflow-y-auto px-4 py-3.5 [scrollbar-width:thin]">
            {messages.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center px-4 text-center">
                <div className="relative mb-3.5 flex h-12 w-12 items-center justify-center rounded-2xl border border-[#e07a5f]/25 bg-[#e07a5f]/12 text-[#e07a5f] shadow-[0_0_32px_rgba(224,122,95,0.22)]">
                  <AndromedaIcon className="h-6 w-6" />
                </div>
                <p className="text-[13px] font-medium tracking-tight text-foreground">
                  Nexus AI Workspace Assistant
                </p>
                <p className="mt-1.5 max-w-[260px] text-[11px] leading-relaxed text-muted-foreground">
                  Ask across your notes, tasks &amp; habits, plan tasks into Dexie, or press{' '}
                  <kbd className="rounded border border-white/15 bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-foreground/85">
                    Ctrl+V
                  </kbd>{' '}
                  to attach a screenshot.
                </p>
              </div>
            ) : (
              messages.map((msg) => {
                const isUser = msg.role === 'user';
                const parsedPlan = !isUser
                  ? parseTaskPlanFromMessage(msg.text)
                  : null;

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
                        'max-w-[90%] rounded-2xl px-3.5 py-2.5 text-[13px]',
                        isUser
                          ? 'bg-[#e07a5f] text-white shadow-sm'
                          : 'w-full border border-white/10 bg-white/[0.04] text-foreground',
                      )}
                    >
                      {msg.imageDataUrl ? (
                        <img
                          src={msg.imageDataUrl}
                          alt="Attached prompt image"
                          className="mb-2 max-h-44 w-auto rounded-lg border border-black/20 object-contain"
                        />
                      ) : null}

                      {isUser ? (
                        msg.text ? (
                          <p className="whitespace-pre-wrap break-words leading-relaxed">
                            {msg.text}
                          </p>
                        ) : null
                      ) : msg.text && parsedPlan ? (
                        <>
                          {parsedPlan.displayText ? (
                            <Suspense
                              fallback={
                                <p className="whitespace-pre-wrap text-[13px]">
                                  {parsedPlan.displayText}
                                </p>
                              }
                            >
                              <QuickChatMarkdown content={parsedPlan.displayText} />
                            </Suspense>
                          ) : null}
                          {parsedPlan.isStreamingPlanBlock ? (
                            <span className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-[11px] text-muted-foreground">
                              <Loader2
                                className="h-3 w-3 animate-spin text-[#e07a5f]"
                                aria-hidden="true"
                              />
                              <span>Đang tạo kế hoạch Task…</span>
                            </span>
                          ) : null}
                          {parsedPlan.tasks.length > 0 ? (
                            <TaskPlanCard
                              tasks={parsedPlan.tasks}
                              linkedNoteId={activeNoteId}
                            />
                          ) : null}
                          {msg.actions && msg.actions.length > 0 ? (
                            <AgentActionCard actions={msg.actions} />
                          ) : null}
                        </>
                      ) : msg.actions && msg.actions.length > 0 ? (
                        <>
                          <AgentActionCard actions={msg.actions} />
                          {streaming ? (
                            <span className="mt-2 inline-flex items-center gap-2 text-xs text-muted-foreground">
                              <Loader2
                                className="h-3.5 w-3.5 animate-spin text-[#e07a5f]"
                                aria-hidden="true"
                              />
                              <span>{toolActivity || 'Thinking…'}</span>
                            </span>
                          ) : null}
                        </>
                      ) : (
                        <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                          <Loader2
                            className="h-3.5 w-3.5 animate-spin text-[#e07a5f]"
                            aria-hidden="true"
                          />
                          <span>{toolActivity || 'Thinking…'}</span>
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
              className="mx-3.5 mb-2 flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-[11px] text-foreground"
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

          {/* Composer & Quick Action Chips */}
          <div className="shrink-0 border-t border-white/10 bg-[#121514]/80 px-3.5 pt-2.5 pb-3">
            {/* Quick Action Chips (Hidden Scrollbar) */}
            <div
              role="group"
              aria-label="Quick AI Actions"
              className="mb-2.5 flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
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
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-foreground/90 transition-all hover:border-[#e07a5f]/45 hover:bg-[#e07a5f]/12 hover:text-[#f29b82] disabled:opacity-40 cursor-pointer"
              >
                <CalendarCheck2
                  className="h-3 w-3 text-[#e07a5f]"
                  aria-hidden="true"
                />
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
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-foreground/90 transition-all hover:border-[#e07a5f]/45 hover:bg-[#e07a5f]/12 hover:text-[#f29b82] disabled:opacity-40 cursor-pointer"
              >
                <NotebookText
                  className="h-3 w-3 text-[#e07a5f]"
                  aria-hidden="true"
                />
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
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-foreground/90 transition-all hover:border-[#e07a5f]/45 hover:bg-[#e07a5f]/12 hover:text-[#f29b82] disabled:opacity-40 cursor-pointer"
              >
                <Compass
                  className="h-3 w-3 text-[#e07a5f]"
                  aria-hidden="true"
                />
                <span>Hỏi về trang hiện tại</span>
              </button>

              <button
                type="button"
                disabled={streaming || processingImage}
                onClick={() =>
                  handleQuickAction(
                    getTaskPlannerPrompt(pathname, Boolean(activeNoteId)),
                  )
                }
                title="Plan Tasks with AI"
                data-testid="quick-chip-plan-tasks"
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-foreground/90 transition-all hover:border-[#e07a5f]/45 hover:bg-[#e07a5f]/12 hover:text-[#f29b82] disabled:opacity-40 cursor-pointer"
              >
                <ListTodo
                  className="h-3 w-3 text-[#e07a5f]"
                  aria-hidden="true"
                />
                <span>Lên kế hoạch Task</span>
              </button>
            </div>

            {pendingImage ? (
              <div className="mb-2 flex items-center gap-2">
                <div className="relative inline-block">
                  <img
                    src={pendingImage}
                    alt="Image preview"
                    className="h-14 w-14 rounded-xl border border-white/15 object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => setPendingImage(null)}
                    aria-label="Remove attached image"
                    className="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full border border-white/15 bg-[#121514] text-foreground shadow-sm hover:bg-destructive hover:text-destructive-foreground cursor-pointer"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
                <span className="text-[11px] text-muted-foreground">
                  Image ready (max 1280px)
                </span>
              </div>
            ) : null}

            {/* Unified Pill Composer */}
            <div className="flex items-end gap-1.5 rounded-2xl border border-white/10 bg-white/[0.03] px-2 py-1.5 transition-colors focus-within:border-[#e07a5f]/55 focus-within:bg-white/[0.045]">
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
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-white/[0.07] hover:text-foreground disabled:opacity-40 cursor-pointer"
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
                placeholder="Ask Nexus AI or plan tasks… (Ctrl+V image)"
                aria-label="Chat message"
                className="max-h-28 min-h-[32px] flex-1 resize-none bg-transparent py-1.5 text-xs leading-relaxed text-foreground placeholder:text-muted-foreground/75 focus:outline-none"
              />

              <span className="hidden pb-2 font-mono text-[10px] text-muted-foreground/50 sm:inline">
                Enter ↵
              </span>

              {streaming ? (
                <button
                  type="button"
                  onClick={handleStopStreaming}
                  aria-label="Stop response"
                  title="Stop response"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-destructive text-destructive-foreground transition-opacity hover:opacity-90 cursor-pointer"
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
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#e07a5f] text-white shadow-sm transition-all hover:bg-[#e07a5f]/90 active:scale-95 disabled:opacity-35 cursor-pointer"
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </section>
      ) : null}

      {/* Sleek Dark-Glass Floating Action Button */}
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-label={open ? 'Close Nexus AI Chat' : 'Open Nexus AI Chat'}
        data-testid="quick-ai-chat-fab"
        className={cn(
          'group fixed flex h-12 w-12 items-center justify-center rounded-full border bg-[#121514]/90 backdrop-blur-xl transition-all duration-200 hover:scale-105 active:scale-95 cursor-pointer',
          open
            ? 'border-[#e07a5f]/50 text-foreground shadow-[0_0_24px_rgba(224,122,95,0.28)]'
            : 'border-white/15 text-[#e07a5f] shadow-[0_12px_32px_rgba(0,0,0,0.55)] hover:border-[#e07a5f]/45 hover:shadow-[0_0_26px_rgba(224,122,95,0.3)]',
          fabBottomClass,
        )}
      >
        <X
          className={cn(
            'absolute h-5 w-5 transition-all duration-200',
            open ? 'scale-100 rotate-0 opacity-100' : 'scale-50 -rotate-45 opacity-0',
          )}
          aria-hidden="true"
        />
        <AndromedaIcon
          className={cn(
            'h-6 w-6 transition-all duration-300',
            open
              ? 'scale-50 rotate-45 opacity-0'
              : 'scale-100 rotate-0 opacity-100 group-hover:rotate-12',
          )}
        />
      </button>
    </>
  );
}
