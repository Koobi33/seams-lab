// Stateful (2025-era, session id) Streamable HTTP server on MCP SDK v1, for session-loss probes.
// Usage: tsx server/server-v1.ts --port N
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { McpServer } from 'mcp-sdk-v1/server/mcp.js';
import { StreamableHTTPServerTransport } from 'mcp-sdk-v1/server/streamableHttp.js';
import * as z from 'zod/v4';

const port = Number(process.argv[process.argv.indexOf('--port') + 1]) || 3370;
const transports = new Map<string, StreamableHTTPServerTransport>();

const build = () => {
    const server = new McpServer({ name: 'seams-lab-v1', version: '0.1.0' });
    server.registerTool('echo', { description: 'Echo text back', inputSchema: { text: z.string() } }, async ({ text }) => ({
        content: [{ type: 'text', text }]
    }));
    server.registerTool('slow_task', { description: 'Works for N seconds, stops early if cancelled', inputSchema: { seconds: z.number() } }, async ({ seconds }, extra) => {
        for (let done = 0; done < seconds; done++) {
            if (extra.signal.aborted) {
                console.error(`[v1] slow_task cancelled after ${done}s`);
                return { content: [{ type: 'text', text: `cancelled after ${done}s` }] };
            }
            await new Promise(r => setTimeout(r, 1000));
        }
        console.error(`[v1] slow_task finished all ${seconds}s`);
        return { content: [{ type: 'text', text: 'done' }] };
    });
    return server;
};

createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined;
    const sid = req.headers['mcp-session-id'] as string | undefined;
    let transport = sid ? transports.get(sid) : undefined;
    if (sid && !transport) {
        console.error(`[v1] 404 for unknown session ${sid}`);
        res.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32001, message: 'Session not found' }, id: null }));
        return;
    }
    if (!transport) {
        transport = new StreamableHTTPServerTransport({
            sessionIdGenerator: () => randomUUID(),
            onsessioninitialized: id => {
                transports.set(id, transport!);
                console.error(`[v1] new session ${id}`);
            }
        });
        await build().connect(transport);
    }
    await transport.handleRequest(req, res, body);
}).listen(port, '127.0.0.1', () => console.error(`[v1] listening on http://127.0.0.1:${port}/mcp`));
