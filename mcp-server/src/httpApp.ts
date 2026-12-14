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
    const urlPath = new URL(rawUrl, 'http://localhost').pathname;

    if (method === 'OPTIONS') {
      res.writeHead(204, corsHeaders);
      res.end();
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

      try {
        const upstreamUrl = `${deps.config.supabaseUrl}/.well-known/oauth-authorization-server/auth/v1`;
        const upstreamRes = await fetchFn(upstreamUrl, {
          headers: { Accept: 'application/json' },
        });
        const text = await upstreamRes.text();
        res.writeHead(upstreamRes.status, {
          'Content-Type':
            upstreamRes.headers.get('content-type') ??
            'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=300',
          ...corsHeaders,
        });
        res.end(text);
      } catch (err) {
        writeJson(
          res,
          502,
          {
            error: 'upstream_auth_metadata_unavailable',
            message: err instanceof Error ? err.message : String(err),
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
