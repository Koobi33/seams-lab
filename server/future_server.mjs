// futureblock scenario (MCP spec #3624): content blocks of an unknown type, sent as is. Plain JSON-RPC over stdio with
// no SDK, because both McpServer (v2) and Server (v1) validate their own tools/call result and answer -32602 instead.
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

// compat-* scenarios: `--compat <quirk>` adds one forward-compatibility quirk; `none` is the control.
// notify: an unknown server notification; caps: unknown capability keys; fields: extra fields on tools and
// resource contents; meta: an unknown _meta key on the result; version: initialize answers protocolVersion
// 2099-01-01 (spec: the client SHOULD disconnect); loglevel: a log notification with an unknown level; role: a prompt
// message with an unknown role. Spec 2025-11-25: these schema objects are open.
const quirk = process.argv.includes('--compat') ? process.argv[process.argv.indexOf('--compat') + 1] : '';
const event = m => process.env.SEAMS_EVENT_LOG && appendFileSync(process.env.SEAMS_EVENT_LOG, m + '\n');
const xf = o => (quirk === 'fields' ? { ...o, x_future_field: { nested: [1, 2] } } : o);
const unknownNote = { method: 'notifications/x_future_event', params: { value: 1 } };

const unknown = { type: 'x_future_block', value: 1 };
const known = { type: 'text', text: 'known text' };
const results = { future_block: [known, unknown], future_block_only: [unknown], future_fields: [{ ...known, x_future_field: 1 }], compat_tool: [known] };
const prompts = { pg_future: [known, unknown], pg_future_only: [unknown], pg_compat: [known, { type: 'text', text: 'second text' }] };
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const log = m => process.stderr.write(`[future] ${m}\n`);
const send = m => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');

const handlers = {
    initialize: p => ({
        protocolVersion: quirk === 'version' ? '2099-01-01' : VERSIONS.includes(p?.protocolVersion) ? p.protocolVersion : VERSIONS[0],
        capabilities:
            quirk === 'caps'
                ? { tools: { listChanged: false, x_future_flag: true }, prompts: {}, resources: {}, x_future_capability: { enabled: true } }
                : quirk ? { tools: {}, prompts: {}, resources: {}, logging: {} } : { tools: {}, prompts: {} },
        serverInfo: { name: 'future', version: '1.0.0' }
    }),
    ping: () => ({}),
    'logging/setLevel': () => ({}),
    'tools/list': () => ({ tools: Object.keys(results).map(name => xf({ name, description: `Tool ${name}`, inputSchema: { type: 'object', properties: {} } })) }),
    'tools/call': p => {
        if (!results[p?.name]) throw { code: -32602, message: `Unknown tool: ${p?.name}` };
        if (quirk === 'notify') send(unknownNote), event('sent x_future_event before tools/call result');
        if (quirk === 'loglevel') send({ method: 'notifications/message', params: { level: 'x_future_level', logger: 'future', data: 'log line' } }), event('sent log with level x_future_level');
        return { content: results[p.name], ...(quirk === 'meta' ? { _meta: { 'com.example/x_future': { a: 1 } } } : {}) };
    },
    'resources/list': () => ({ resources: [xf({ uri: 'lab://compat', name: 'compat', mimeType: 'text/plain' })] }),
    'resources/templates/list': () => ({ resourceTemplates: [] }),
    'resources/read': p => ({ contents: [xf({ uri: p?.uri ?? 'lab://compat', mimeType: 'text/plain', text: 'known text' })], ...(quirk === 'meta' ? { _meta: { 'com.example/x_future': { a: 1 } } } : {}) }),
    'prompts/list': () => ({ prompts: Object.keys(prompts).map(name => ({ name, description: `Prompt ${name}` })) }),
    'prompts/get': p => {
        if (!prompts[p?.name]) throw { code: -32602, message: `Unknown prompt: ${p?.name}` };
        // role quirk: the second message of pg_compat gets a role from a newer spec.
        return { messages: prompts[p.name].map((content, i) => ({ role: quirk === 'role' && p.name === 'pg_compat' && i === 1 ? 'x_future_role' : 'user', content })) };
    }
};

createInterface({ input: process.stdin }).on('line', line => {
    if (!line.trim()) return;
    let m;
    try { m = JSON.parse(line); } catch { return send({ id: null, error: { code: -32700, message: 'Parse error' } }); }
    if (m.method === undefined) return event(`client sent a response: ${line.slice(0, 200)}`); // we send no requests, so this answers a notification
    if (m.id === undefined) {
        if (m.method === 'notifications/initialized' && quirk === 'notify') send(unknownNote), event('sent x_future_event after initialized');
        return;
    }
    log(`${m.method}${m.params?.name ? ` ${m.params.name}` : ''}`);
    const h = handlers[m.method];
    if (!h) return send({ id: m.id, error: { code: -32601, message: `Method not found: ${m.method}` } });
    try { send({ id: m.id, result: h(m.params) }); } catch (e) { send({ id: m.id, error: { code: e.code ?? -32603, message: e.message ?? String(e) } }); }
});
