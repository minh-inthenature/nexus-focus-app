import { createServer } from 'node:http';
import { loadConfigFromEnv } from './auth/oauth.js';
import { createMcpHttpHandler } from './httpApp.js';

const config = loadConfigFromEnv();
const handler = createMcpHttpHandler({ config });

const httpServer = createServer((req, res) => {
  void handler(req, res);
});

httpServer.listen(config.port, () => {
  console.log(
    `[nexus-mcp] Streamable HTTP server listening on http://0.0.0.0:${config.port}/mcp`,
  );
  console.log(
    `[nexus-mcp] Protected Resource Metadata: ${config.publicUrl}/.well-known/oauth-protected-resource`,
  );
});
