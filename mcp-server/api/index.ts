import type { IncomingMessage, ServerResponse } from 'node:http';
import { loadConfigFromEnv } from '../src/auth/oauth.js';
import { createMcpHttpHandler } from '../src/httpApp.js';

const config = loadConfigFromEnv();
const handler = createMcpHttpHandler({ config });

export default async function vercelHandler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse,
): Promise<void> {
  await handler(req, res, req.body);
}
