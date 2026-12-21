import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { createMcpHttpHandler } from '../src/httpApp.js';
import { SlidingWindowRateLimiter } from '../src/services/rateLimit.js';
import { dateKeySchema } from '../src/utils/validation.js';

function invokeHandler(
  handler: ReturnType<typeof createMcpHttpHandler>,
  opts: { method?: string; url: string; headers?: Record<string, string> },
) {
  return new Promise<{ status: number; body: string }>((resolve) => {
    const socket = new Socket();
    const req = new IncomingMessage(socket);
    req.method = opts.method ?? 'GET';
    req.url = opts.url;
    req.headers = opts.headers ?? {};

    const res = new ServerResponse(req);
    const chunks: Buffer[] = [];
    const origWrite = res.write.bind(res);
    res.write = ((chunk: unknown) => {
      if (chunk) chunks.push(Buffer.from(String(chunk)));
      return origWrite(chunk as string);
    }) as typeof res.write;
    const origEnd = res.end.bind(res);
    res.end = ((chunk?: unknown) => {
      if (chunk) chunks.push(Buffer.from(String(chunk)));
      resolve({
        status: res.statusCode,
        body: Buffer.concat(chunks).toString('utf8'),
      });
      return origEnd(chunk as string);
    }) as typeof res.end;

    void handler(req, res);
  });
}

describe('AUD-019 & AUD-032 — MCP rate limiter, HTTP guards, and validation', () => {
  it('validates real calendar dates in dateKeySchema', () => {
    expect(dateKeySchema.safeParse('2026-02-28').success).toBe(true);
    expect(dateKeySchema.safeParse('2026-02-31').success).toBe(false);
    expect(dateKeySchema.safeParse('2026-99-99').success).toBe(false);
  });

  it('evicts expired idle keys in SlidingWindowRateLimiter', () => {
    const limiter = new SlidingWindowRateLimiter(10, 5_000);
    limiter.checkAndConsume('user-old', 1_000);
    limiter.checkAndConsume('user-new', 10_000);
    // Automatic eviction removed user-old (t=1000) when user-new arrived at t=10000
    expect(limiter.size).toBe(1);
    const removed = limiter.evictExpired(16_000);
    expect(removed).toBe(1);
    expect(limiter.size).toBe(0);
  });

  it('rejects malformed URLs with 400 and disallowed Origins with 403', async () => {
    const handler = createMcpHttpHandler({
      config: {
        port: 3001,
        publicUrl: 'http://localhost:3001',
        supabaseUrl: 'https://example.supabase.co',
        supabaseAnonKey: 'anon',
        allowedOrigins: ['https://allowed.example'],
        writeRateLimitPerMinute: 30,
        defaultTimezone: 'UTC',
      },
    });

    const badUrl = await invokeHandler(handler, {
      url: 'http://[::1',
    });
    expect(badUrl.status).toBe(400);

    const badOrigin = await invokeHandler(handler, {
      url: '/mcp',
      headers: { origin: 'https://evil.example' },
    });
    expect(badOrigin.status).toBe(403);
  });

  it('caches OAuth authorization metadata and sanitizes 502 errors', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ issuer: 'https://auth.example' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const handler = createMcpHttpHandler({
      config: {
        port: 3001,
        publicUrl: 'http://localhost:3001',
        supabaseUrl: 'https://example.supabase.co',
        supabaseAnonKey: 'anon',
        allowedOrigins: [],
        writeRateLimitPerMinute: 30,
        defaultTimezone: 'UTC',
      },
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const r1 = await invokeHandler(handler, {
      url: '/.well-known/oauth-authorization-server',
    });
    const r2 = await invokeHandler(handler, {
      url: '/.well-known/oauth-authorization-server',
    });
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const failingHandler = createMcpHttpHandler({
      config: {
        port: 3001,
        publicUrl: 'http://localhost:3001',
        supabaseUrl: 'https://example.supabase.co',
        supabaseAnonKey: 'anon',
        allowedOrigins: [],
        writeRateLimitPerMinute: 30,
        defaultTimezone: 'UTC',
      },
      fetchImpl: vi
        .fn()
        .mockRejectedValue(new Error('secret-internal-host:5432')),
    });
    const rFail = await invokeHandler(failingHandler, {
      url: '/.well-known/oauth-authorization-server',
    });
    expect(rFail.status).toBe(502);
    expect(rFail.body).not.toContain('secret-internal-host');
  });
});
