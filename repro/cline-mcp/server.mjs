// stdio MCP server: a slow tool that logs whether it was cancelled, and a fast one.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { appendFileSync } from 'node:fs';
import { z } from 'zod';

// Cline keeps a stdio server's stderr, so log to a file next to this script.
const log = line => appendFileSync(new URL('server.log', import.meta.url), line + '\n');

const server = new McpServer({ name: 'lab', version: '1.0.0' });
server.registerTool('slow_task', { inputSchema: { seconds: z.number() } }, async ({ seconds }, { signal }) => {
    for (let i = 0; i < seconds * 10; i++) {
        if (signal.aborted) {
            log(`[server] slow_task cancelled after ${i / 10}s`);
            return { content: [{ type: 'text', text: 'cancelled' }] };
        }
        await new Promise(r => setTimeout(r, 100));
    }
    log(`[server] slow_task ran all ${seconds}s`);
    return { content: [{ type: 'text', text: 'done' }] };
});
server.registerTool('ping', { inputSchema: {} }, async () => ({ content: [{ type: 'text', text: 'pong' }] }));
await server.connect(new StdioServerTransport());
