import type { QuickChatConfig, QuickChatMessage } from '../types';

type OpenAiContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

interface OpenAiChatMessage {
  role: 'user' | 'assistant';
  content: string | OpenAiContentPart[];
}

export interface StreamQuickChatOptions {
  readonly config: QuickChatConfig;
  readonly messages: readonly QuickChatMessage[];
  readonly sessionId: string;
  readonly signal?: AbortSignal;
  readonly onDelta: (delta: string) => void;
}

function formatOpenAiMessages(
  messages: readonly QuickChatMessage[],
): OpenAiChatMessage[] {
  return messages.map((msg) => {
    if (msg.role === 'user' && msg.imageDataUrl) {
      const parts: OpenAiContentPart[] = [];
      if (msg.text.trim()) {
        parts.push({ type: 'text', text: msg.text });
      }
      parts.push({
        type: 'image_url',
        image_url: { url: msg.imageDataUrl },
      });
      return { role: 'user', content: parts };
    }
    return { role: msg.role, content: msg.text };
  });
}

async function extractErrorMessage(response: Response): Promise<string> {
  if (response.status === 401 || response.status === 403) {
    return 'Invalid or unauthorized API key (HTTP ' + response.status + '). Check your key in Settings.';
  }

  try {
    const text = await response.text();
    if (!text) return `Request failed with HTTP ${response.status}.`;
    try {
      const json = JSON.parse(text) as {
        error?: { message?: string } | string;
        message?: string;
      };
      if (typeof json.error === 'string' && json.error) return json.error;
      if (
        json.error &&
        typeof json.error === 'object' &&
        typeof json.error.message === 'string' &&
        json.error.message
      ) {
        return json.error.message;
      }
      if (typeof json.message === 'string' && json.message) {
        return json.message;
      }
    } catch {
      // Fall through to raw text
    }
    return `HTTP ${response.status}: ${text.slice(0, 200)}`;
  } catch {
    return `Request failed with HTTP ${response.status}.`;
  }
}

/**
 * Streams an OpenAI-compatible `/chat/completions` response and emits text
 * deltas incrementally via `onDelta`. Falls back to JSON when the server
 * returns a non-streaming payload.
 */
export async function streamQuickChatCompletion({
  config,
  messages,
  sessionId,
  signal,
  onDelta,
}: StreamQuickChatOptions): Promise<void> {
  const baseUrl = config.baseUrl.trim().replace(/\/+$/, '');
  const apiKey = config.apiKey.trim();
  const model = config.model.trim() || 'muse-spark';

  if (!baseUrl) {
    throw new Error('Base URL is required. Configure it in chat settings.');
  }
  if (!apiKey) {
    throw new Error('API key is missing. Paste your API key in chat settings.');
  }

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        stream: true,
        user: `nexus-quick-chat-${sessionId}`,
        messages: formatOpenAiMessages(messages),
      }),
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new Error(
      `Network or CORS error reaching ${baseUrl}. Make sure the API server is running and allows requests from this origin.`,
    );
  }

  if (!response.ok) {
    throw new Error(await extractErrorMessage(response));
  }

  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    const json = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = json.choices?.[0]?.message?.content;
    if (typeof content === 'string' && content) {
      onDelta(content);
    }
    return;
  }

  if (!response.body) {
    throw new Error('Streaming response body is unavailable.');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  const processLine = (rawLine: string): boolean => {
    const line = rawLine.trim();
    if (!line || line.startsWith(':')) return false;
    if (!line.startsWith('data:')) return false;

    const data = line.slice(5).trim();
    if (data === '[DONE]') return true;

    try {
      const parsed = JSON.parse(data) as {
        choices?: Array<{
          delta?: { content?: string | null };
          message?: { content?: string | null };
        }>;
        error?: { message?: string };
      };
      if (parsed.error?.message) {
        throw new Error(parsed.error.message);
      }
      const delta =
        parsed.choices?.[0]?.delta?.content ??
        parsed.choices?.[0]?.message?.content;
      if (typeof delta === 'string' && delta.length > 0) {
        onDelta(delta);
      }
    } catch (err) {
      if (err instanceof SyntaxError) {
        // Ignore partial or malformed SSE JSON frame
        return false;
      }
      throw err;
    }
    return false;
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';

    for (const line of lines) {
      const finished = processLine(line);
      if (finished) {
        await reader.cancel().catch(() => undefined);
        return;
      }
    }
  }

  if (buffer.trim()) {
    processLine(buffer);
  }
}
