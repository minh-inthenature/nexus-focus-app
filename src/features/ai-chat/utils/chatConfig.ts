import {
  DEFAULT_GEMINI_MODEL,
  getStoredGeminiApiKey,
  getStoredGeminiModel,
  saveGeminiApiKey,
  saveGeminiModel,
} from '@/services/geminiService';
import type { QuickChatConfig } from '../types';

export const DEFAULT_QUICK_CHAT_CONFIG: QuickChatConfig = {
  apiKey: '',
  model: DEFAULT_GEMINI_MODEL,
};

export function loadQuickChatConfig(): QuickChatConfig {
  return {
    apiKey: getStoredGeminiApiKey(),
    model: getStoredGeminiModel(),
  };
}

export function saveQuickChatConfig(config: QuickChatConfig): void {
  saveGeminiApiKey(config.apiKey);
  saveGeminiModel(config.model);
}
