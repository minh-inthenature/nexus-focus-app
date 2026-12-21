import { createServer } from 'node:http';
import { loadConfigFromEnv } from './auth/oauth.js';
import { createMcpHttpHandler } from './httpApp.js';

const config = loadConfigFromEnv();
const handler = createMcpHttpHandler({ config });

const httpServer = createServer((req, res) => {
  void handler(req, res).catch((err) => {
    console.error('[nexus-mcp] Unhandled request error:', err);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'internal_server_error' }));
    } else if (!res.writableEnded) {
      res.end();
    }
  });
});

httpServer.listen(config.port, () => {
  console.log(
    `[nexus-mcp] Streamable HTTP server listening on http://0.0.0.0:${config.port}/mcp`,
  );
  console.log(
    `[nexus-mcp] Protected Resource Metadata: ${config.publicUrl}/.well-known/oauth-protected-resource`,
  );
});
