// httptransport scenario: a Streamable HTTP server written by hand (no SDK), so each transport rule can be bent on
// purpose and every request is logged with its headers. Speaks the 2025 era only (server/discover gets -32601).
// Path /mcp/<mode>: stream (SSE answers with a priming event, GET stream held open), noget (GET gets 405),
// json (every request answered with application/json). Usage: tsx server/transport_server.ts --port N
import { randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';

type Msg = { jsonrpc: '2.0'; id?: string | number; method?: string; params?: { name?: string; arguments?: { text?: string }; protocolVersion?: string }; result?: unknown; error?: unknown };
type Session = { mode: string; version: string; n: number; replay: Map<string, Msg>; dropped: Set<string>; waiting: Map<string, (m: Msg) => void>; streams: Set<ServerResponse> };

const LOG = process.env.SEAMS_EVENT_LOG;
const event = (e: object) => LOG && appendFileSync(LOG, JSON.stringify({ t: Date.now(), ...e }) + '\n');
const VERSIONS = ['2025-03-26', '2025-06-18', '2025-11-25'];
const sessions = new Map<string, Session>();
const TOOLS = [
    { name: 'echo', description: 'Echo the text back.', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } },
    { name: 'pingme', description: 'Pings the client on the response stream, then answers.', inputSchema: { type: 'object', properties: {} } },
    { name: 'drop_end', description: 'Closes the response stream after its first event, then replays the answer on resume.', inputSchema: { type: 'object', properties: {} } },
    { name: 'drop_cut', description: 'Cuts the TCP connection after the first event, then replays the answer on resume.', inputSchema: { type: 'object', properties: {} } }
];
const text = (id: Msg['id'], t: string): Msg => ({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: t }] } });

const sseHead = (res: ServerResponse, sid?: string) => res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', ...(sid && { 'mcp-session-id': sid }) });
const sseEvent = (res: ServerResponse, id: string, msg?: Msg, retry?: number) => res.write(`id: ${id}\n${retry ? `retry: ${retry}\n` : ''}data: ${msg ? JSON.stringify(msg) : ''}\n\n`);
// One answer in the mode's format; SSE gets the priming event (2025-11-25 SHOULD) before the response.
const answer = (res: ServerResponse, s: Session | undefined, mode: string, msg: Msg, sid?: string) => {
    if (mode === 'json') return res.writeHead(200, { 'content-type': 'application/json', ...(sid && { 'mcp-session-id': sid }) }).end(JSON.stringify(msg));
    sseHead(res, sid);
    const tag = s ? `${s.n}-${randomUUID().slice(0, 8)}` : randomUUID().slice(0, 8);
    sseEvent(res, `${tag}-0`);
    sseEvent(res, `${tag}-1`, msg);
    res.end();
};
const fail = (res: ServerResponse, status: number, message: string) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message }, id: null }));

let count = 0;
const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const mode = /^\/mcp\/(\w+)$/.exec(url.pathname)?.[1];
    if (!mode) return fail(res, 404, 'not found');
    let raw = '';
    for await (const chunk of req) raw += chunk;
    let msg: Msg | undefined;
    try {
        msg = raw ? JSON.parse(raw) : undefined;
    } catch {}
    const h = (k: string) => (req.headers[k] as string | undefined) ?? null;
    const sid = h('mcp-session-id');
    const s = sid ? sessions.get(sid) : undefined;
    const kind = msg?.method ?? (msg && 'id' in msg ? 'response' : undefined);
    event({ http: req.method, mode, sid, pv: h('mcp-protocol-version'), accept: h('accept'), lastEventId: h('last-event-id'), kind, id: msg?.id ?? null, tool: msg?.params?.name ?? null });

    if (req.method === 'DELETE') {
        if (!s) return fail(res, sid ? 404 : 400, 'no session');
        sessions.delete(sid!);
        for (const r of s.streams) r.end();
        return res.writeHead(200).end();
    }
    if (req.method === 'GET') {
        if (!sid) return fail(res, 400, 'missing Mcp-Session-Id');
        if (!s) return fail(res, 404, 'session not found');
        const last = h('last-event-id');
        const replay = last ? s.replay.get(last) : undefined;
        if (replay) {
            s.replay.delete(last!);
            event({ note: 'resume', mode, sid, lastEventId: last });
            sseHead(res);
            sseEvent(res, `${s.n}-r-${randomUUID().slice(0, 8)}`, replay);
            return res.end();
        }
        if (mode === 'noget') return res.writeHead(405, { allow: 'POST, DELETE' }).end();
        sseHead(res);
        res.flushHeaders();
        s.streams.add(res);
        res.on('close', () => s.streams.delete(res));
        return;
    }
    if (req.method !== 'POST') return res.writeHead(405).end();
    if (!msg || Array.isArray(msg)) return fail(res, 400, 'one JSON-RPC message per POST');

    if (msg.method === 'initialize') {
        const asked = msg.params?.protocolVersion ?? '';
        const version = VERSIONS.includes(asked) ? asked : VERSIONS.at(-1)!;
        const id = randomUUID();
        const fresh: Session = { mode, version, n: ++count, replay: new Map(), dropped: new Set(), waiting: new Map(), streams: new Set() };
        sessions.set(id, fresh);
        event({ note: 'session', mode, sid: id, asked, version });
        return answer(res, fresh, mode, { jsonrpc: '2.0', id: msg.id, result: { protocolVersion: version, capabilities: { tools: {} }, serverInfo: { name: 'seams-transport', version: '1.0.0' } } }, id);
    }
    // 2026-07-28 clients probe first; -32601 sends them to initialize like any 2025-era server.
    if (msg.method === 'server/discover') return answer(res, undefined, 'json', { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } } as Msg);
    if (!sid) return fail(res, 400, 'missing Mcp-Session-Id');
    if (!s) return fail(res, 404, 'session not found');
    if (!msg.method) {
        // A response to one of our requests (pingme): 202, no body.
        s.waiting.get(String(msg.id))?.(msg);
        return res.writeHead(202).end();
    }
    if (msg.id === undefined) return res.writeHead(202).end();
    if (msg.method === 'ping') return answer(res, s, mode, { jsonrpc: '2.0', id: msg.id, result: {} });
    if (msg.method === 'tools/list') return answer(res, s, mode, { jsonrpc: '2.0', id: msg.id, result: { tools: TOOLS } });
    if (msg.method !== 'tools/call') return answer(res, s, mode, { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } } as Msg);
    const tool = msg.params?.name;
    if (tool === 'echo') return answer(res, s, mode, text(msg.id, `echo:${msg.params?.arguments?.text ?? ''}`));
    if (tool === 'pingme' && mode !== 'json') {
        sseHead(res);
        const pingId = `srv-ping-${randomUUID().slice(0, 8)}`;
        sseEvent(res, `${s.n}-${pingId}-0`);
        const got = new Promise<Msg | undefined>(resolve => {
            s.waiting.set(pingId, resolve);
            setTimeout(() => resolve(undefined), 10_000);
        });
        sseEvent(res, `${s.n}-${pingId}-1`, { jsonrpc: '2.0', id: pingId, method: 'ping' });
        const reply = await got;
        event({ note: reply ? 'ping answered' : 'ping unanswered', mode, sid });
        sseEvent(res, `${s.n}-${pingId}-2`, text(msg.id, reply ? 'pingme: client answered ping' : 'pingme: no answer to ping'));
        return res.end();
    }
    if (tool === 'drop_end' || tool === 'drop_cut') {
        // A re-sent POST (instead of GET + Last-Event-ID) gets a normal answer.
        if (s.dropped.has(tool)) return answer(res, s, mode, text(msg.id, `${tool}: answered the re-sent request`));
        s.dropped.add(tool);
        sseHead(res);
        const eid = `${s.n}-${tool}-${randomUUID().slice(0, 8)}`;
        s.replay.set(eid, text(msg.id, `${tool}: replayed after resume`));
        sseEvent(res, eid, undefined, 500);
        setTimeout(() => {
            event({ note: 'drop', mode, sid, tool, eventId: eid });
            if (tool === 'drop_end') res.end();
            else res.socket?.destroy();
        }, 100);
        return;
    }
    return answer(res, s, mode, text(msg.id, `${tool}: ok`));
});
const port = Number(process.argv[process.argv.indexOf('--port') + 1]) || 3334;
server.listen(port, '127.0.0.1', () => console.error(`[transport] listening on http://127.0.0.1:${port}/mcp/<mode>`));
