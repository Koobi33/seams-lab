// MCP server over Streamable HTTP. Each tool answers normally, after one line the SSE spec tells a client to ignore.
// Usage: node server.mjs <port>
import http from 'node:http';

const lines = {
    plain: '',
    comment: ': hi\n',
    unknown_field: 'foo: bar\n',
    unknown_field_no_colon: 'ping\n',
    data_no_colon: 'data\n\n',
    repeated_event: 'event: message\nevent: message\n',
    repeated_id: 'id: a\nid: b\n',
    repeated_retry: 'retry: 100\nretry: 100\n',
    decimal_retry: 'retry: 1.5\n',
    empty_retry: 'retry:\n'
};

http.createServer(async (req, res) => {
    if (req.method !== 'POST') return res.writeHead(405).end();
    let body = '';
    for await (const chunk of req) body += chunk;
    const { id, method, params } = JSON.parse(body);
    if (id === undefined) return res.writeHead(202).end();
    const json = message => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, ...message }));
    if (method === 'initialize')
        return json({ result: { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'sse', version: '1' } } });
    if (method === 'tools/list') return json({ result: { tools: Object.keys(lines).map(name => ({ name, inputSchema: { type: 'object' } })) } });
    if (method !== 'tools/call') return json({ error: { code: -32601, message: 'Method not found' } });
    console.log('ran', params.name);
    const message = { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'ok' }] } };
    res.writeHead(200, { 'content-type': 'text/event-stream' }).end(`${lines[params.name]}data: ${JSON.stringify(message)}\n\n`);
}).listen(Number(process.argv[2]), '127.0.0.1');
