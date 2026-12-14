import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { SlidingWindowRateLimiter } from '../services/rateLimit.js';
import { registerReadTools } from '../tools/readTools.js';
import { registerWriteTools } from '../tools/writeTools.js';
import type { AuthenticatedMcpContext } from '../types.js';

export function createNexusMcpServer(
  ctx: AuthenticatedMcpContext,
  rateLimiter: SlidingWindowRateLimiter,
): McpServer {
  const server = new McpServer({
    name: 'nexus-workspace-mcp',
    version: '1.0.0',
  });

  registerReadTools(server, ctx);
  registerWriteTools(server, ctx, rateLimiter);

  return server;
}
