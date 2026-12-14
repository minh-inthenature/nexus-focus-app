import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMcpHttpHandler } from '../src/httpApp.js';
import type { McpServerConfig } from '../src/types.js';
import { createEmptyStore, createMockSupabaseForTokens } from './mockSupabase.js';

describe('MCP OAuth 2.1 Discovery, Auth Enforcement, & RLS Isolation', () => {
  const store = createEmptyStore();
  let server: Server;
  let baseUrl = '';

  const config: McpServerConfig = {
    supabaseUrl: 'https://demo-project.supabase.co',
    supabaseAnonKey: 'anon-key-test',
    publicUrl: 'https://mcp.nexus.test',
    allowedOrigins: ['https://chatgpt.com', 'http://localhost:5173'],
    port: 0,
    writeRateLimitPerMinute: 30,
    defaultTimezone: 'Asia/Ho_Chi_Minh',
  };

  beforeAll(async () => {
    store.notes.push(
      {
        id: 'note-u1',
        user_id: 'user-1',
        folder_id: null,
        title: 'User 1 Secret Roadmap',
        content: 'Private user 1 content',
        note_type: 'markdown',
        is_favorite: false,
        is_daily: false,
        revision: 1,
        created_at: '2026-12-10T00:00:00.000Z',
        updated_at: '2026-12-14T00:00:00.000Z',
        deleted_at: null,
      },
      {
        id: 'note-u2',
        user_id: 'user-2',
        folder_id: null,
        title: 'User 2 Confidential Note',
        content: 'Private user 2 content',
        note_type: 'markdown',
        is_favorite: false,
        is_daily: false,
        revision: 1,
        created_at: '2026-12-10T00:00:00.000Z',
        updated_at: '2026-12-14T00:00:00.000Z',
        deleted_at: null,
      },
    );

    const clientFactory = createMockSupabaseForTokens(store, {
      'token-user-1': { id: 'user-1', email: 'u1@example.com' },
      'token-user-2': { id: 'user-2', email: 'u2@example.com' },
    });

    const handler = createMcpHttpHandler({
      config,
      clientFactory,
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            issuer: 'https://demo-project.supabase.co/auth/v1',
            authorization_endpoint: 'https://demo-project.supabase.co/auth/v1/oauth/authorize',
            token_endpoint: 'https://demo-project.supabase.co/auth/v1/oauth/token',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )) as typeof fetch,
    });

    server = createServer((req, res) => {
      void handler(req, res);
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('serves RFC 9728 Protected Resource Metadata & OAuth Authorization Server metadata', async () => {
    const prmRes = await fetch(`${baseUrl}/.well-known/oauth-protected-resource`);
    expect(prmRes.status).toBe(200);
    const prm = (await prmRes.json()) as {
      resource: string;
      authorization_servers: string[];
      bearer_methods_supported: string[];
    };
    expect(prm.resource).toBe('https://mcp.nexus.test/mcp');
    expect(prm.authorization_servers).toEqual([
      'https://demo-project.supabase.co/auth/v1',
    ]);
    expect(prm.bearer_methods_supported).toEqual(['header']);

    const authMetaRes = await fetch(
      `${baseUrl}/.well-known/oauth-authorization-server`,
    );
    expect(authMetaRes.status).toBe(200);
    const authMeta = (await authMetaRes.json()) as { issuer: string };
    expect(authMeta.issuer).toBe('https://demo-project.supabase.co/auth/v1');
  });

  it('handles CORS preflight for ChatGPT origin', async () => {
    const res = await fetch(`${baseUrl}/mcp`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://chatgpt.com' },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe(
      'https://chatgpt.com',
    );
  });

  it('returns 401 with WWW-Authenticate resource_metadata when token is missing or invalid', async () => {
    const missingRes = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
    });
    expect(missingRes.status).toBe(401);
    const wwwAuth = missingRes.headers.get('www-authenticate') ?? '';
    expect(wwwAuth).toContain(
      'resource_metadata="https://mcp.nexus.test/.well-known/oauth-protected-resource"',
    );

    const badRes = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer forged-token',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
    });
    expect(badRes.status).toBe(401);
    expect(badRes.headers.get('www-authenticate')).toContain('invalid_token');
  });

  it('connects over Streamable HTTP and isolates data per authenticated user', async () => {
    const transport1 = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: {
        headers: { Authorization: 'Bearer token-user-1' },
      },
    });
    const client1 = new Client({ name: 'chatgpt-test', version: '1.0.0' });
    await client1.connect(transport1);

    const tools = await client1.listTools();
    expect(tools.tools.length).toBe(16);

    const res1 = await client1.callTool({ name: 'search_notes', arguments: {} });
    const parsed1 = JSON.parse(
      (res1.content as Array<{ text: string }>)[0]!.text,
    ) as { notes: Array<{ title: string }> };
    expect(parsed1.notes.map((n) => n.title)).toEqual(['User 1 Secret Roadmap']);
    await client1.close();

    // User 2 cannot see User 1's note
    const transport2 = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: {
        headers: { Authorization: 'Bearer token-user-2' },
      },
    });
    const client2 = new Client({ name: 'chatgpt-test', version: '1.0.0' });
    await client2.connect(transport2);

    const res2 = await client2.callTool({ name: 'search_notes', arguments: {} });
    const parsed2 = JSON.parse(
      (res2.content as Array<{ text: string }>)[0]!.text,
    ) as { notes: Array<{ title: string }> };
    expect(parsed2.notes.map((n) => n.title)).toEqual([
      'User 2 Confidential Note',
    ]);
    await client2.close();
  });
});
