// Stateful Streamable HTTP server on the MCP TypeScript SDK. After a restart it answers the old
// session id with 404 and {"error": {"code": -32001, "message": "Session not found"}}, as the SDK's
// transport does for an unknown session.
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';

const transports = {};
createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : undefined;
    const sid = req.headers['mcp-session-id'];
    let transport = transports[sid];
    if (sid && !transport) {
        // Same answer the SDK's transport gives for a session it doesn't know (validateSession).
        res.writeHead(404, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32001, message: 'Session not found' }, id: null }));
    }
    if (!transport) {
        transport = new StreamableHTTPServerTransport({
            sessionIdGenerator: () => randomUUID(),
            onsessioninitialized: id => (transports[id] = transport),
        });
        const server = new McpServer({ name: 'lab', version: '1.0.0' });
        server.registerTool('echo', { inputSchema: { text: z.string() } }, async ({ text }) => ({ content: [{ type: 'text', text }] }));
        await server.connect(transport);
    }
    await transport.handleRequest(req, res, body);
}).listen(Number(process.argv[2] ?? 3399), '127.0.0.1');
