import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';

void serveStdio(() => {
  const server = new McpServer({ name: 'crashy', version: '1.0.0' });
  server.registerTool('ping', { description: 'ping' }, async () => ({ content: [{ type: 'text', text: 'pong' }] }));
  server.registerTool('crash', { description: 'exit the server' }, async () => process.exit(1));
  return server;
});
