// futureblock scenario (MCP spec #3624): content blocks of an unknown type, sent as is. Plain JSON-RPC over stdio with
// no SDK, because both McpServer (v2) and Server (v1) validate their own tools/call result and answer -32602 instead.
import { createInterface } from 'node:readline';

const unknown = { type: 'x_future_block', value: 1 };
const known = { type: 'text', text: 'known text' };
const results = { future_block: [known, unknown], future_block_only: [unknown], future_fields: [{ ...known, x_future_field: 1 }] };
const prompts = { pg_future: [known, unknown], pg_future_only: [unknown] };
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const log = m => process.stderr.write(`[future] ${m}\n`);
const send = m => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');

const handlers = {
    initialize: p => ({
        protocolVersion: VERSIONS.includes(p?.protocolVersion) ? p.protocolVersion : VERSIONS[0],
        capabilities: { tools: {}, prompts: {} },
        serverInfo: { name: 'future', version: '1.0.0' }
    }),
    ping: () => ({}),
    'tools/list': () => ({ tools: Object.keys(results).map(name => ({ name, description: `Tool ${name}`, inputSchema: { type: 'object', properties: {} } })) }),
    'tools/call': p => {
        if (!results[p?.name]) throw { code: -32602, message: `Unknown tool: ${p?.name}` };
        return { content: results[p.name] };
    },
    'prompts/list': () => ({ prompts: Object.keys(prompts).map(name => ({ name, description: `Prompt ${name}` })) }),
    'prompts/get': p => {
        if (!prompts[p?.name]) throw { code: -32602, message: `Unknown prompt: ${p?.name}` };
        return { messages: prompts[p.name].map(content => ({ role: 'user', content })) };
    }
};

createInterface({ input: process.stdin }).on('line', line => {
    if (!line.trim()) return;
    let m;
    try { m = JSON.parse(line); } catch { return send({ id: null, error: { code: -32700, message: 'Parse error' } }); }
    if (m.id === undefined || m.method === undefined) return; // notifications and responses
    log(`${m.method}${m.params?.name ? ` ${m.params.name}` : ''}`);
    const h = handlers[m.method];
    if (!h) return send({ id: m.id, error: { code: -32601, message: `Method not found: ${m.method}` } });
    try { send({ id: m.id, result: h(m.params) }); } catch (e) { send({ id: m.id, error: { code: e.code ?? -32603, message: e.message ?? String(e) } }); }
});
