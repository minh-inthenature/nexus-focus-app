import {
  buildNexusContext,
  streamGeminiChat,
  type BuildNexusContextOptions,
} from '@/services/geminiService';
import type { QuickChatConfig, QuickChatMessage } from '../types';

export interface StreamQuickChatOptions {
  readonly config: QuickChatConfig;
  readonly messages: readonly QuickChatMessage[];
  readonly contextOptions?: BuildNexusContextOptions;
  readonly signal?: AbortSignal;
  readonly onDelta: (delta: string) => void;
}

/**
 * Builds live Dexie workspace context and streams a Google Gemini completion
 * directly from the client.
 */
export async function streamQuickChatCompletion({
  config,
  messages,
  contextOptions,
  signal,
  onDelta,
}: StreamQuickChatOptions): Promise<void> {
  const context = await buildNexusContext(contextOptions);
  await streamGeminiChat({
    apiKey: config.apiKey,
    model: config.model,
    messages,
    systemInstruction: context.systemInstruction,
    signal,
    onDelta,
  });
}
