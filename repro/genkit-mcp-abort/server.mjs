// stdio MCP server with one slow tool that logs whether it was cancelled.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const server = new McpServer({ name: 'lab', version: '1.0.0' });
server.registerTool('slow_task', { inputSchema: { seconds: z.number() } }, async ({ seconds }, { signal }) => {
    for (let i = 0; i < seconds * 10; i++) {
        if (signal.aborted) {
            console.error(`[server] slow_task cancelled after ${i / 10}s`);
            return { content: [{ type: 'text', text: 'cancelled' }] };
        }
        await new Promise(r => setTimeout(r, 100));
    }
    console.error(`[server] slow_task ran all ${seconds}s`);
    return { content: [{ type: 'text', text: 'done' }] };
});
await server.connect(new StdioServerTransport());
