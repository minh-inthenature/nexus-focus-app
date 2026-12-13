import type { AgentActionRecord } from '@/services/nexusAgentTools';

export interface QuickChatConfig {
  readonly apiKey: string;
  readonly model: string;
}

export interface QuickChatMessage {
  readonly id: string;
  readonly role: 'user' | 'assistant';
  readonly text: string;
  readonly imageDataUrl?: string;
  readonly actions?: readonly AgentActionRecord[];
  readonly createdAt: number;
}
