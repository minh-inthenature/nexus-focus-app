import type { QuickChatConfig } from '../types';

export const QUICK_CHAT_CONFIG_STORAGE_KEY = 'nexus:quick-ai-chat-config';

export const DEFAULT_QUICK_CHAT_CONFIG: QuickChatConfig = {
  baseUrl: 'http://127.0.0.1:18610/v1',
  apiKey: '',
  model: 'muse-spark',
};

export function loadQuickChatConfig(): QuickChatConfig {
  if (typeof window === 'undefined') {
    return DEFAULT_QUICK_CHAT_CONFIG;
  }
  try {
    const raw = window.localStorage.getItem(QUICK_CHAT_CONFIG_STORAGE_KEY);
    if (!raw) return DEFAULT_QUICK_CHAT_CONFIG;
    const parsed = JSON.parse(raw) as Partial<QuickChatConfig>;
    return {
      baseUrl:
        typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim()
          ? parsed.baseUrl.trim()
          : DEFAULT_QUICK_CHAT_CONFIG.baseUrl,
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
      model:
        typeof parsed.model === 'string' && parsed.model.trim()
          ? parsed.model.trim()
          : DEFAULT_QUICK_CHAT_CONFIG.model,
    };
  } catch {
    return DEFAULT_QUICK_CHAT_CONFIG;
  }
}

export function saveQuickChatConfig(config: QuickChatConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      QUICK_CHAT_CONFIG_STORAGE_KEY,
      JSON.stringify(config),
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function createQuickChatSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
