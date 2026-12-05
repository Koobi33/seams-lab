// stdio MCP server with one slow tool that logs whether it was cancelled.
// Gemini CLI does not show server stderr, so the log also goes to server.log.
import { appendFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const log = msg => (console.error(msg), appendFileSync(new URL('server.log', import.meta.url), msg + '\n'));

const server = new McpServer({ name: 'lab', version: '1.0.0' });
server.registerTool('slow_task', { inputSchema: { seconds: z.number() } }, async ({ seconds }, { signal }) => {
    log(`[server] slow_task started (${seconds}s)`);
    signal.addEventListener('abort', () => log('[server] got notifications/cancelled'));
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
await server.connect(new StdioServerTransport());
