export interface QuickChatConfig {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly model: string;
}

export interface QuickChatMessage {
  readonly id: string;
  readonly role: 'user' | 'assistant';
  readonly text: string;
  readonly imageDataUrl?: string;
  readonly createdAt: number;
}
