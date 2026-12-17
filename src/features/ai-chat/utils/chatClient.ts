import {
  buildNexusContext,
  runAgenticGeminiChat,
  type BuildNexusContextOptions,
} from '@/services/geminiService';
import type { AgentActionRecord } from '@/services/nexusAgentTools';
import type { QuickChatConfig, QuickChatMessage } from '../types';

export interface StreamQuickChatOptions {
  readonly config: QuickChatConfig;
  readonly messages: readonly QuickChatMessage[];
  readonly contextOptions?: BuildNexusContextOptions;
  readonly userId?: string;
  readonly signal?: AbortSignal;
  readonly onDelta: (delta: string) => void;
  readonly onToolActivity?: (label: string | null) => void;
  readonly onActions?: (actions: readonly AgentActionRecord[]) => void;
}

/**
 * Builds live Dexie workspace context and runs the multi-turn agentic
 * Google Gemini function-calling loop directly from the client.
 */
export async function streamQuickChatCompletion({
  config,
  messages,
  contextOptions,
  userId,
  signal,
  onDelta,
  onToolActivity,
  onActions,
}: StreamQuickChatOptions): Promise<void> {
  signal?.throwIfAborted();
  const context = await buildNexusContext(contextOptions);
  signal?.throwIfAborted();
  await runAgenticGeminiChat({
    apiKey: config.apiKey,
    model: config.model,
    messages,
    systemInstruction: context.systemInstruction,
    userId,
    activeNoteId: contextOptions?.activeNoteId ?? null,
    pathname: contextOptions?.pathname,
    signal,
    onDelta,
    onToolActivity,
    onActions,
  });
}
