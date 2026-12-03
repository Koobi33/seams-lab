// Minimal stdio MCP server: `echo` answers, `crash` exits the process mid-call.
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod/v4';

const build = () => {
  const server = new McpServer({ name: 'repro', version: '0.0.1' }, { capabilities: { tools: {}, logging: {} } });
  server.registerTool('echo', { inputSchema: z.object({ text: z.string() }) }, async ({ text }) => ({ content: [{ type: 'text', text }] }));
  server.registerTool('crash', { inputSchema: z.object({}) }, async () => {
    setTimeout(() => process.exit(1), 100);
    return new Promise(() => {});
  });
  return server;
};
void serveStdio(build);
