import type { IncomingMessage } from 'node:http';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { AuthenticatedMcpContext, McpServerConfig } from '../types.js';
import { resolveTimezone } from '../utils/validation.js';

const DEFAULT_ALLOWED_ORIGINS = [
  'https://chatgpt.com',
  'https://chat.openai.com',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
] as const;

export function loadConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): McpServerConfig {
  const supabaseUrl = (env.SUPABASE_URL ?? env.VITE_SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const supabaseAnonKey = (env.SUPABASE_ANON_KEY ?? env.VITE_SUPABASE_ANON_KEY ?? '').trim();
  const publicUrl = (env.MCP_PUBLIC_URL ?? 'http://localhost:3001').trim().replace(/\/+$/, '');

  const rawOrigins = (env.MCP_ALLOWED_ORIGINS ?? '').trim();
  const allowedOrigins = rawOrigins
    ? rawOrigins
        .split(',')
        .map((o) => o.trim().replace(/\/+$/, ''))
        .filter(Boolean)
    : [...DEFAULT_ALLOWED_ORIGINS];

  const port = Number.parseInt(env.PORT ?? '3001', 10);
  const rateLimit = Number.parseInt(env.MCP_WRITE_RATE_LIMIT_PER_MIN ?? '30', 10);

  return {
    supabaseUrl,
    supabaseAnonKey,
    publicUrl,
    allowedOrigins,
    port: Number.isFinite(port) && port > 0 ? port : 3001,
    writeRateLimitPerMinute:
      Number.isFinite(rateLimit) && rateLimit > 0 ? rateLimit : 30,
    defaultTimezone: resolveTimezone(env.DEFAULT_TIMEZONE, 'Asia/Ho_Chi_Minh'),
  };
}

export function buildProtectedResourceMetadata(config: McpServerConfig) {
  return {
    resource: `${config.publicUrl}/mcp`,
    authorization_servers: [`${config.supabaseUrl}/auth/v1`],
    scopes_supported: ['openid', 'email', 'profile'],
    bearer_methods_supported: ['header'],
    resource_name: 'Nexus Workspace MCP',
  };
}

export function buildWwwAuthenticateHeader(
  config: McpServerConfig,
  errorCode?: 'invalid_request' | 'invalid_token' | 'insufficient_scope',
  errorDescription?: string,
): string {
  const parts = [
    `Bearer resource_metadata="${config.publicUrl}/.well-known/oauth-protected-resource"`,
    'scope="openid email profile"',
  ];
  if (errorCode) {
    parts.push(`error="${errorCode}"`);
  }
  if (errorDescription) {
    const safeDesc = errorDescription.replace(/"/g, "'");
    parts.push(`error_description="${safeDesc}"`);
  }
  return parts.join(', ');
}

export function extractBearerToken(req: Pick<IncomingMessage, 'headers'>): string | null {
  const raw = req.headers.authorization;
  const header = Array.isArray(raw) ? raw[0] : raw;
  if (!header) return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match || !match[1]) return null;
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}

export function resolveCorsHeaders(
  originHeader: string | string[] | undefined,
  allowedOrigins: readonly string[],
): Record<string, string> {
  const origin = Array.isArray(originHeader) ? originHeader[0] : originHeader;
  const normalized = origin?.trim().replace(/\/+$/, '');
  const allowOrigin =
    normalized && (allowedOrigins.includes('*') || allowedOrigins.includes(normalized))
      ? normalized
      : allowedOrigins[0] ?? 'https://chatgpt.com';

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers':
      'Authorization, Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version, X-Nexus-Timezone',
    'Access-Control-Expose-Headers': 'WWW-Authenticate, Mcp-Session-Id',
    Vary: 'Origin',
  };
}

export class McpAuthError extends Error {
  readonly status: number;
  readonly errorCode: 'invalid_request' | 'invalid_token';

  constructor(
    message: string,
    errorCode: 'invalid_request' | 'invalid_token' = 'invalid_token',
    status = 401,
  ) {
    super(message);
    this.name = 'McpAuthError';
    this.errorCode = errorCode;
    this.status = status;
  }
}

export type SupabaseClientFactory = (
  supabaseUrl: string,
  supabaseAnonKey: string,
  bearerToken: string,
) => SupabaseClient;

export const defaultSupabaseClientFactory: SupabaseClientFactory = (
  supabaseUrl,
  supabaseAnonKey,
  bearerToken,
) =>
  createClient(supabaseUrl, supabaseAnonKey, {
    global: {
      headers: {
        Authorization: `Bearer ${bearerToken}`,
      },
    },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

export async function authenticateBearerRequest(
  req: Pick<IncomingMessage, 'headers'>,
  config: McpServerConfig,
  clientFactory: SupabaseClientFactory = defaultSupabaseClientFactory,
): Promise<AuthenticatedMcpContext> {
  if (!config.supabaseUrl || !config.supabaseAnonKey) {
    throw new Error('Server missing SUPABASE_URL or SUPABASE_ANON_KEY configuration.');
  }

  const token = extractBearerToken(req);
  if (!token) {
    throw new McpAuthError(
      'Missing Bearer access token.',
      'invalid_request',
      401,
    );
  }

  const userClient = clientFactory(
    config.supabaseUrl,
    config.supabaseAnonKey,
    token,
  );

  const {
    data: { user },
    error,
  } = await userClient.auth.getUser(token);

  if (error || !user) {
    throw new McpAuthError(
      'Invalid or expired OAuth access token.',
      'invalid_token',
      401,
    );
  }

  const tzHeader = req.headers['x-nexus-timezone'];
  const requestedTz = Array.isArray(tzHeader) ? tzHeader[0] : tzHeader;

  return {
    userId: user.id,
    ...(user.email ? { userEmail: user.email } : {}),
    supabase: userClient,
    defaultTimezone: resolveTimezone(requestedTz, config.defaultTimezone),
  };
}
