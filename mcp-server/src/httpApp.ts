import type { IncomingMessage, ServerResponse } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  authenticateBearerRequest,
  buildProtectedResourceMetadata,
  buildWwwAuthenticateHeader,
  McpAuthError,
  resolveCorsHeaders,
  type SupabaseClientFactory,
  defaultSupabaseClientFactory,
} from './auth/oauth.js';
import { createNexusMcpServer } from './mcp/createServer.js';
import { SlidingWindowRateLimiter } from './services/rateLimit.js';
import type { McpServerConfig } from './types.js';

export interface McpHttpHandlerDeps {
  readonly config: McpServerConfig;
  readonly rateLimiter?: SlidingWindowRateLimiter;
  readonly clientFactory?: SupabaseClientFactory;
  readonly fetchImpl?: typeof fetch;
}

function writeJson(
  res: ServerResponse,
  statusCode: number,
  body: unknown,
  extraHeaders: Record<string, string> = {},
): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(payload);
}

/**
 * Creates a request handler supporting Streamable HTTP `/mcp`, RFC 9728
 * Protected Resource Metadata, RFC 8414 Authorization Server Metadata proxy,
 * CORS preflight, and health checks. Suitable for both Node HTTP and Vercel.
 */
export function createMcpHttpHandler(deps: McpHttpHandlerDeps) {
  const rateLimiter =
    deps.rateLimiter ??
    new SlidingWindowRateLimiter(deps.config.writeRateLimitPerMinute, 60_000);
  const metadataRateLimiter = new SlidingWindowRateLimiter(30, 60_000);
  let cachedAuthMetadata: {
    status: number;
    contentType: string;
    body: string;
    expiresAt: number;
  } | null = null;
  const clientFactory = deps.clientFactory ?? defaultSupabaseClientFactory;
  const fetchFn = deps.fetchImpl ?? fetch;

  return async function handleMcpHttpRequest(
    req: IncomingMessage,
    res: ServerResponse,
    parsedBody?: unknown,
  ): Promise<void> {
    const corsHeaders = resolveCorsHeaders(
      req.headers.origin,
      deps.config.allowedOrigins,
    );

    const method = (req.method ?? 'GET').toUpperCase();
    const rawUrl = req.url ?? '/';
    let urlPath: string;
    try {
      urlPath = new URL(rawUrl, 'http://localhost').pathname;
    } catch {
      writeJson(res, 400, { error: 'invalid_request_url' }, corsHeaders);
      return;
    }

    if (method === 'OPTIONS') {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }

    if (
      req.headers.origin &&
      deps.config.allowedOrigins.length > 0 &&
      !deps.config.allowedOrigins.includes('*') &&
      !deps.config.allowedOrigins.includes(req.headers.origin)
    ) {
      writeJson(res, 403, { error: 'forbidden_origin' }, corsHeaders);
      return;
    }

    if (method === 'GET' && (urlPath === '/' || urlPath === '/health')) {
      writeJson(
        res,
        200,
        {
          status: 'ok',
          service: 'nexus-workspace-mcp',
          protocol: 'streamable-http',
        },
        corsHeaders,
      );
      return;
    }

    if (
      method === 'GET' &&
      (urlPath === '/.well-known/oauth-protected-resource' ||
        urlPath === '/.well-known/oauth-protected-resource/mcp')
    ) {
      writeJson(
        res,
        200,
        buildProtectedResourceMetadata(deps.config),
        {
          ...corsHeaders,
          'Cache-Control': 'public, max-age=300',
        },
      );
      return;
    }

    if (
      method === 'GET' &&
      (urlPath === '/.well-known/oauth-authorization-server' ||
        urlPath === '/.well-known/openid-configuration')
    ) {
      if (!deps.config.supabaseUrl) {
        writeJson(
          res,
          500,
          { error: 'SUPABASE_URL is not configured.' },
          corsHeaders,
        );
        return;
      }

      const clientIp =
        (typeof req.headers['x-forwarded-for'] === 'string'
          ? req.headers['x-forwarded-for'].split(',')[0]?.trim()
          : undefined) ||
        req.socket?.remoteAddress ||
        'unknown';
      const metaQuota = metadataRateLimiter.checkAndConsume(`meta:${clientIp}`);
      if (!metaQuota.allowed) {
        writeJson(
          res,
          429,
          { error: 'rate_limit_exceeded' },
          {
            ...corsHeaders,
            'Retry-After': String(metaQuota.retryAfterSeconds),
          },
        );
        return;
      }

      if (cachedAuthMetadata && cachedAuthMetadata.expiresAt > Date.now()) {
        res.writeHead(cachedAuthMetadata.status, {
          'Content-Type': cachedAuthMetadata.contentType,
          'Cache-Control': 'public, max-age=300',
          ...corsHeaders,
        });
        res.end(cachedAuthMetadata.body);
        return;
      }

      try {
        const upstreamUrl = `${deps.config.supabaseUrl}/.well-known/oauth-authorization-server/auth/v1`;
        const upstreamRes = await fetchFn(upstreamUrl, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(5_000),
        });
        const text = await upstreamRes.text();
        const contentType =
          upstreamRes.headers.get('content-type') ??
          'application/json; charset=utf-8';
        if (upstreamRes.ok) {
          cachedAuthMetadata = {
            status: upstreamRes.status,
            contentType,
            body: text,
            expiresAt: Date.now() + 300_000,
          };
        }
        res.writeHead(upstreamRes.status, {
          'Content-Type': contentType,
          'Cache-Control': 'public, max-age=300',
          ...corsHeaders,
        });
        res.end(text);
      } catch {
        writeJson(
          res,
          502,
          {
            error: 'upstream_auth_metadata_unavailable',
          },
          corsHeaders,
        );
      }
      return;
    }

    if (urlPath !== '/mcp') {
      writeJson(res, 404, { error: 'Not found' }, corsHeaders);
      return;
    }

    let authContext;
    try {
      authContext = await authenticateBearerRequest(
        req,
        deps.config,
        clientFactory,
      );
    } catch (err) {
      if (err instanceof McpAuthError) {
        writeJson(
          res,
          err.status,
          {
            error: err.errorCode,
            error_description: err.message,
          },
          {
            ...corsHeaders,
            'WWW-Authenticate': buildWwwAuthenticateHeader(
              deps.config,
              err.errorCode,
              err.message,
            ),
          },
        );
        return;
      }
      writeJson(
        res,
        500,
        { error: 'server_error', message: 'Authentication verification failed.' },
        corsHeaders,
      );
      return;
    }

    // Apply CORS headers before delegating to the MCP transport
    for (const [key, val] of Object.entries(corsHeaders)) {
      res.setHeader(key, val);
    }

    const server = createNexusMcpServer(authContext, rateLimiter);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    res.on('close', () => {
      void transport.close();
      void server.close();
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, parsedBody);
    } catch (err) {
      if (!res.headersSent) {
        writeJson(
          res,
          500,
          {
            jsonrpc: '2.0',
            error: {
              code: -32603,
              message:
                err instanceof Error ? err.message : 'Internal MCP server error',
            },
            id: null,
          },
          corsHeaders,
        );
      }
    }
  };
}
