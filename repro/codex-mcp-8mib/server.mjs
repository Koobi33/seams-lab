// stdio MCP server on the v2 TypeScript SDK (current protocol revision, answers server/discover).
// big_output returns a text result of the given size; weather is a small follow-up call.
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod/v4';

serveStdio(() => {
    const server = new McpServer({ name: 'lab', version: '1.0.0' });
    server.registerTool('big_output', { inputSchema: z.object({ bytes: z.number() }) }, async ({ bytes }) => ({ content: [{ type: 'text', text: 'x'.repeat(bytes) }] }));
    server.registerTool('weather', { inputSchema: z.object({ city: z.string() }) }, async ({ city }) => ({ content: [{ type: 'text', text: `${city}: 21C` }] }));
    return server;
});
