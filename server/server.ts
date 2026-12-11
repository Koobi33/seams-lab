// seams-lab MCP server (MCP TS SDK v2). stdio by default, Streamable HTTP with --http [--port N].
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, writeSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { serve } from '@hono/node-server';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { acceptedContent, createMcpHandler, inputRequired, isLegacyRequest, McpServer, ResourceNotFoundError, ResourceTemplate, WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/server';
import { serveStdio, StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod/v4';

const ROOT = path.resolve(import.meta.dirname, '../sandbox');
const CAPS_LOG = path.resolve(import.meta.dirname, '../logs/caps-wire.log');
const text = (t: string): CallToolResult => ({ content: [{ type: 'text', text: t }] });
// Server-side events for the runner (bin/seams-lab.ts): it cannot see this process's stderr.
const event = (line: string) => {
    console.error(`[server] ${line}`);
    if (process.env.SEAMS_EVENT_LOG) appendFileSync(process.env.SEAMS_EVENT_LOG, `${line}\n`);
};

// Trust boundary: tool input paths must stay inside ROOT.
function resolveInside(p: string): string {
    const full = path.resolve(ROOT, p);
    if (full !== ROOT && !full.startsWith(ROOT + path.sep)) throw new Error(`path escapes sandbox: ${p}`);
    return full;
}

async function listFiles(dir: string): Promise<string[]> {
    const out: string[] = [];
    for (const e of await readdir(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) out.push(...(await listFiles(full)));
        else out.push(full);
    }
    return out;
}

// sampling scenario: the createMessage params per case. "params" and "tools" carry every optional field, so the
// runner can check what reached the client's handler (bin/seams-lab.ts sampleAnswer echoes them back; replies carry sent=).
const SAMPLE_FULL = {
    systemPrompt: 'seams system prompt',
    temperature: 0.7,
    stopSequences: ['SEAMS_STOP'],
    metadata: { seams: 'meta-1' },
    modelPreferences: { hints: [{ name: 'seams-hint' }], costPriority: 0.1, speedPriority: 0.2, intelligencePriority: 0.9 },
    includeContext: 'none'
};
const SAMPLE_TOOLS = { tools: [{ name: 'seams_lookup', description: 'Look up a word', inputSchema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] } }], toolChoice: { mode: 'auto' } };
const SAMPLE_PARAMS = (c: string) => ({
    messages: [{ role: 'user', content: { type: 'text', text: `seams-case=${c}` } }],
    maxTokens: c === 'params' || c === 'tools' ? 77 : 64,
    ...((c === 'params' || c === 'tools') && SAMPLE_FULL),
    ...(c === 'tools' && SAMPLE_TOOLS)
});

// Request ids of slow_task calls with ignoreCancel: the SDK must not abort them, or it drops their result.
const ignoreCancel = new Set<unknown>();

let lateTool: unknown;
// subscribe scenario (SEAMS_SUBSCRIBE=1): lab://counter with resources.subscribe. Module-level so the HTTP server's
// per-request instances share it; `notifier` is the HTTP handler's subscriptions/listen bus (2026-07-28 over HTTP).
// ressub scenarios: SEAMS_SUBSCRIBE=nosub serves resources with listChanged but without subscribe.
const NOSUB = process.env.SEAMS_SUBSCRIBE === 'nosub';
const SUBSCRIBE = process.env.SEAMS_SUBSCRIBE === '1' || NOSUB;
// logging scenario: SEAMS_NO_LOGGING=1 serves without the logging capability (loggingnone). completion scenario:
// SEAMS_COMPLETE=1 adds the completions capability, one prompt and one resource template to complete.
const LOGGING = process.env.SEAMS_NO_LOGGING !== '1';
const COMPLETE = process.env.SEAMS_COMPLETE === '1';
const LOG_LEVELS = ['debug', 'info', 'notice', 'warning', 'error', 'critical', 'alert', 'emergency'] as const;
// completion/complete answers per argument (see the handler below). The prefix filters; item=over returns 150 values.
const COMPLETIONS: Record<string, string[]> = { language: ['python', 'pypy', 'pyspark', 'rust', 'ruby'], name: ['readme.md', 'report.csv', 'notes.txt'] };
const FRAMEWORKS: Record<string, string[]> = { python: ['django', 'fastapi', 'flask'], rust: ['axum', 'actix'] };
// resblob scenario (SEAMS_RESBLOB=1): resources/read edge cases (spec 2025-11-25 server/resources, 2026-07-28 not-found
// code). Raw handlers, so each result goes out exactly as built (blob without mimeType, two contents in one read).
const RESBLOB = process.env.SEAMS_RESBLOB === '1';
// Deterministic bytes (LCG), so a client that re-encodes or truncates a blob shows up in the hash.
const noise = (n: number, seed: number) => {
    const b = Buffer.alloc(n);
    for (let i = 0, x = seed; i < n; i++) b[i] = (x = (Math.imul(x, 1103515245) + 12345) >>> 0) >>> 24;
    return b;
};
// A real 128x128 RGB PNG (~49 KB: stored deflate over noise), so a client that sniffs or decodes images accepts it.
const png = () => {
    const [w, h] = [128, 128];
    const raw = Buffer.concat(Array.from({ length: h }, (_, y) => Buffer.concat([Buffer.from([0]), noise(w * 3, y + 1)])));
    const chunk = (type: string, data: Buffer) => {
        const td = Buffer.concat([Buffer.from(type), data]);
        const len = Buffer.alloc(4);
        len.writeUInt32BE(data.length);
        const crc = Buffer.alloc(4);
        crc.writeUInt32BE(crc32(td));
        return Buffer.concat([len, td, crc]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr.set([8, 2, 0, 0, 0], 8);
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 0 })), chunk('IEND', Buffer.alloc(0))]);
};
const BLOBS: Record<string, () => { mimeType?: string; bytes: Buffer }> = {
    'lab://png': () => ({ mimeType: 'image/png', bytes: png() }),
    'lab://nomime': () => ({ bytes: noise(4096, 7) }),
    'lab://large': () => ({ mimeType: 'application/octet-stream', bytes: noise(5 * 1024 * 1024, 11) })
};
const MULTI_BIN = () => noise(2048, 13);
// promptget scenario (SEAMS_PROMPTGET=1): prompts/get edge cases (spec 2025-11-25 server/prompts). Raw handlers, so each
// message goes out exactly as built: arguments echoed, mixed roles, image + audio, embedded text + blob, resource_link.
const PROMPTGET = process.env.SEAMS_PROMPTGET === '1';
const PG_AUDIO = () => noise(3000, 17);
const PG_BIN = () => noise(2048, 19);
// toolmeta scenario (SEAMS_TOOLMETA=1): tool metadata edge cases (spec 2025-11-25 server/tools; 2026-07-28 SEP-2106
// allows any 2020-12 keyword and any JSON value as structuredContent). inputSchema variants, names with '.', '-' and
// 128 chars, structuredContent that breaks / matches outputSchema, and a tool with title, annotations, icons and _meta.
const TOOLMETA = process.env.SEAMS_TOOLMETA === '1';
const obj = (properties: Record<string, unknown>, required?: string[], more: Record<string, unknown> = {}) => ({ type: 'object', properties, ...(required && { required }), ...more });
const WEATHER_OUT = obj({ city: { type: 'string' }, tempC: { type: 'number' } }, ['city', 'tempC']);
const structured = (data: unknown, text = true) => ({ content: text ? [{ type: 'text', text: JSON.stringify(data) }] : [], structuredContent: data });
const TM_LONG = `tm_${'L'.repeat(125)}`;
const TOOLMETA_TOOLS: { name: string; description: string; inputSchema: Record<string, unknown>; outputSchema?: Record<string, unknown>; result?: unknown; [k: string]: unknown }[] = [
    { name: 'tm_bare', description: 'inputSchema is {"type":"object"} only', inputSchema: { type: 'object' } },
    { name: 'tm_noprops', description: 'no parameters, additionalProperties false', inputSchema: obj({}, undefined, { additionalProperties: false }) },
    {
        name: 'tm_refs',
        description: 'a point given through $defs/$ref',
        inputSchema: obj({ point: { $ref: '#/$defs/Point' } }, ['point'], { $defs: { Point: obj({ x: { type: 'number' }, y: { type: 'number' } }, ['x', 'y']) } })
    },
    {
        name: 'tm_anyof',
        description: 'target is a string or an integer; shape is a circle or a square',
        inputSchema: obj(
            {
                target: { anyOf: [{ type: 'string' }, { type: 'integer' }] },
                shape: { oneOf: [obj({ kind: { const: 'circle' }, r: { type: 'number' } }, ['kind', 'r']), obj({ kind: { const: 'square' }, side: { type: 'number' } }, ['kind', 'side'])] }
            },
            ['target', 'shape']
        )
    },
    { name: 'tm_addprops', description: 'tags is a string map', inputSchema: obj({ tags: { type: 'object', additionalProperties: { type: 'string' } } }, ['tags'], { additionalProperties: false }) },
    { name: 'tm_nullable', description: 'note is a string or null', inputSchema: obj({ note: { type: ['string', 'null'] } }, ['note']) },
    { name: 'tm_enum', description: 'mode is fast or slow; count defaults to 3', inputSchema: obj({ mode: { type: 'string', enum: ['fast', 'slow'] }, count: { type: 'integer', default: 3 } }, ['mode']) },
    { name: 'tm.dot.name', description: 'name with dots', inputSchema: obj({}) },
    { name: 'tm-dash-name', description: 'name with dashes', inputSchema: obj({}) },
    { name: TM_LONG, description: '128-character name', inputSchema: obj({}) },
    { name: 'tm_badstruct', description: 'structuredContent breaks outputSchema (tempC is a string)', inputSchema: obj({}), outputSchema: WEATHER_OUT, result: structured({ city: 'Paris', tempC: 'warm' }) },
    { name: 'tm_structonly', description: 'structuredContent only, content empty', inputSchema: obj({}), outputSchema: WEATHER_OUT, result: structured({ city: 'Oslo', tempC: -3 }, false) },
    { name: 'tm_structdup', description: 'structuredContent plus the same JSON as text', inputSchema: obj({}), outputSchema: WEATHER_OUT, result: structured({ city: 'Lima', tempC: 19 }) },
    { name: 'tm_structarray', description: 'array outputSchema and array structuredContent (2026-07-28)', inputSchema: obj({}), outputSchema: { type: 'array', items: { type: 'string' } }, result: structured(['red', 'green']) },
    {
        name: 'tm_annotated',
        title: 'TM Top Title',
        description: 'tool with title, annotations, icons and _meta',
        inputSchema: obj({}),
        annotations: { title: 'TM Annotation Title', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
        icons: [{ src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', mimeType: 'image/png', sizes: ['1x1'] }],
        _meta: { 'lab.example/flag': true }
    }
];
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex').slice(0, 16);
let counter = 0;
let extras = 0;
let notifier: { resourceUpdated(uri: string): void; resourcesChanged(): void } | undefined;
// ressub: the wire's own send, past the 2026-07-28 listen router (on HTTP: the last listen stream), and the id of the
// client's last subscriptions/listen, so stray_updated can put notifications on the wire that the router would drop.
let rawSend: ((m: unknown) => Promise<void>) | undefined;
let lastListenId: unknown;
// dupname scenario (SEAMS_DUP=a|b): one of two servers that both expose "search", plus one tool of its own.
const DUP = process.env.SEAMS_DUP;
const buildDupServer = (id: string): McpServer => {
    const server = new McpServer({ name: `dup-${id}`, version: '0.1.0' }, { capabilities: { tools: {} } });
    const up = id.toUpperCase();
    server.registerTool('search', { description: 'Search the documents', inputSchema: z.object({}) }, async () => (event(`dup ${id} search`), text(`from ${up}`)));
    server.registerTool(`only_${id}`, { description: `A tool only server ${up} has`, inputSchema: z.object({}) }, async () => text(`only ${up}`));
    return server;
};
const buildServer = (): McpServer => {
    if (DUP) return buildDupServer(DUP);
    const server = new McpServer(
        { name: 'seams-lab', version: '0.1.0' },
        { capabilities: { tools: {}, ...(LOGGING && { logging: {} }), ...(SUBSCRIBE && { resources: { listChanged: true, ...(!NOSUB && { subscribe: true }) } }), ...(COMPLETE && { completions: {}, prompts: {}, resources: {} }), ...(RESBLOB && { resources: {} }), ...(PROMPTGET && { prompts: {} }) } }
    );
    const lowLevel = server.server as unknown as { setNotificationHandler: Function; _oncancel(n: unknown): Promise<void> };
    lowLevel.setNotificationHandler('notifications/cancelled', (n: { params: { requestId?: unknown } }) =>
        ignoreCancel.has(n.params.requestId) ? event(`cancel ignored for ${JSON.stringify(n.params.requestId)}`) : lowLevel._oncancel(n)
    );

    // future scenario: a result from a newer server, with a field and a content block type this client doesn't know.
    server.registerTool('future_fields', { description: 'Return a result with extra fields from a newer protocol version', inputSchema: z.object({}) }, async () =>
        ({ content: [{ type: 'text', text: 'known text', x_future_field: 1 }], x_future_field: { a: 1 } }) as unknown as CallToolResult
    );
    server.registerTool('future_block', { description: 'Return a result with a content block type from a newer protocol version', inputSchema: z.object({}) }, async () =>
        ({ content: [{ type: 'text', text: 'known text' }, { type: 'x_future_block', value: 1 }] }) as unknown as CallToolResult
    );

    // elicit scenario: the tool asks the user mid-call. A client without the capability gets an error result here;
    // one that advertises it but has no handler may leave the call hanging.
    server.registerTool('ask_user', { description: 'Ask the user to confirm, then report the answer', inputSchema: z.object({}) }, async (_args, ctx) => {
        try {
            const r = await ctx.mcpReq.elicitInput({ message: 'Proceed?', requestedSchema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] } });
            event(`ask_user answered: ${r.action}`);
            return text(`user answered: ${r.action} ${JSON.stringify(r.content ?? {})}`);
        } catch (e) {
            event(`ask_user elicitation failed: ${(e as Error).message}`);
            return { content: [{ type: 'text', text: `elicitation failed: ${(e as Error).message}` }], isError: true };
        }
    });

    // mrtr scenario: on the 2026-07-28 revision a tool asks for input by returning inputRequired;
    // the client must fulfil the embedded elicitation and retry the call with inputResponses.
    server.registerTool('ask_user_mrtr', { description: 'Ask the user to confirm (multi-round-trip), then report the answer', inputSchema: z.object({}) }, async (_args, ctx) => {
        const responses = ctx.mcpReq.inputResponses as Record<string, { action?: string }> | undefined;
        const action = responses?.confirm?.action;
        if (action && action !== 'accept') {
            event(`ask_user_mrtr answered: ${action}`);
            return text(`user answered: ${action}`);
        }
        const answer = acceptedContent(ctx.mcpReq.inputResponses, 'confirm');
        if (answer === undefined) {
            event(`ask_user_mrtr round 1: inputResponses=${JSON.stringify(ctx.mcpReq.inputResponses ?? null)}`);
            return inputRequired({ inputRequests: { confirm: inputRequired.elicit({ message: 'Proceed?', requestedSchema: z.object({ ok: z.boolean() }) }) } });
        }
        event(`ask_user_mrtr answered: ${JSON.stringify(answer)}`);
        return text(`user answered: ${JSON.stringify(answer)}`);
    });

    // elicit2 scenario: the adapter's elicitation handler answers by the case in the message (see ELICIT2 in
    // bin/seams-lab.ts). 2025 era: a raw elicitation/create, so the result is what the client sent (the SDK's
    // elicitInput would validate it). 2026-07-28: inputRequired with requestState, and the retry is reported raw.
    server.registerTool(
        'elicit_case',
        { description: 'Ask the user one elicitation question and report the raw answer', inputSchema: z.object({ case: z.string(), tag: z.string(), delay: z.number().int().optional() }) },
        async ({ case: c, tag, delay }, ctx) => {
            const message = `seams-case=${c} tag=${tag} delay=${delay ?? 0}`;
            const requestedSchema = { type: 'object' as const, properties: { name: { type: 'string' as const }, age: { type: 'integer' as const } }, required: ['name', 'age'] };
            const modern = server.server.getNegotiatedProtocolVersion() === '2026-07-28';
            if (modern) {
                const env = ctx.mcpReq.envelope as Record<string, { elicitation?: unknown }> | undefined;
                const caps = JSON.stringify(env?.['io.modelcontextprotocol/clientCapabilities']?.elicitation ?? null);
                const answer = ctx.mcpReq.inputResponses?.q;
                if (answer === undefined) {
                    event(`elicit_case ${tag} round 1 caps=${caps} keys=${JSON.stringify(Object.keys(ctx.mcpReq.inputResponses ?? {}))}`);
                    const q = c === 'url' ? inputRequired.elicitUrl({ message, url: `https://example.com/seams/${tag}` }) : inputRequired.elicit({ message, requestedSchema });
                    return inputRequired({ inputRequests: { q }, requestState: `state-${tag}` });
                }
                const state = ctx.mcpReq.requestState<string>();
                event(`elicit_case ${tag} retry answer=${JSON.stringify(answer)} state=${state}`);
                return text(`elicit2 era=2026-07-28 caps=${caps} result=${JSON.stringify(answer)} state=${state ?? 'none'}`);
            }
            const caps = JSON.stringify(server.server.getClientCapabilities()?.elicitation ?? null);
            // The call's own signal: a cancelled tools/call cancels this elicitation (notifications/cancelled to the client).
            const params = c === 'url' ? { mode: 'url', message, url: `https://example.com/seams/${tag}`, elicitationId: `el-${tag}` } : { mode: 'form', message, requestedSchema };
            try {
                const r = (await ctx.mcpReq.send({ method: 'elicitation/create', params } as never, { timeout: 10_000, signal: ctx.mcpReq.signal })) as { action: string; content?: unknown };
                event(`elicit_case ${tag} answered ${JSON.stringify(r)}`);
                return text(`elicit2 era=legacy caps=${caps} result=${JSON.stringify({ action: r.action, content: r.content })}`);
            } catch (e) {
                const err = e as { code?: number; message: string };
                event(`elicit_case ${tag} error code=${err.code} ${err.message}`);
                return text(`elicit2 era=legacy caps=${caps} error code=${err.code ?? 'none'} ${err.message.slice(0, 200)}`);
            }
        }
    );

    // roots scenario. 2025-11-25 client/roots: a raw roots/list (the client SHOULD answer -32601 without the roots
    // capability; `force` sends it anyway). 2026-07-28: inputRequired with an embedded roots/list (capability in the
    // request envelope). Either way the tool reports what came back, unvalidated.
    server.registerTool(
        'list_roots',
        { description: 'Ask the client for its roots and report the raw answer', inputSchema: z.object({ force: z.boolean().nullish() }) },
        async ({ force }, ctx) => {
            if (server.server.getNegotiatedProtocolVersion() === '2026-07-28') {
                const env = ctx.mcpReq.envelope as Record<string, { roots?: unknown }> | undefined;
                const caps = JSON.stringify(env?.['io.modelcontextprotocol/clientCapabilities']?.roots ?? null);
                const answer = ctx.mcpReq.inputResponses?.r;
                if (answer !== undefined) return text(`roots era=2026-07-28 caps=${caps} result=${JSON.stringify(answer)}`);
                if (caps === 'null' && !force) return text(`roots era=2026-07-28 caps=null skipped`);
                return inputRequired({ inputRequests: { r: inputRequired.listRoots() }, requestState: 'roots-1' });
            }
            const caps = JSON.stringify(server.server.getClientCapabilities()?.roots ?? null);
            if (caps === 'null' && !force) return text(`roots era=legacy caps=null skipped`);
            try {
                const r = await ctx.mcpReq.send({ method: 'roots/list' } as never, { timeout: 8000 });
                event(`list_roots answered ${JSON.stringify(r)}`);
                return text(`roots era=legacy caps=${caps} result=${JSON.stringify(r)}`);
            } catch (e) {
                const err = e as { code?: number; message: string };
                event(`list_roots error code=${err.code} ${err.message}`);
                return text(`roots era=legacy caps=${caps} error code=${err.code ?? 'none'} ${err.message.slice(0, 200)}`);
            }
        }
    );

    // sampling scenario. 2025-11-25 client/sampling: a raw sampling/createMessage (no SDK validation of the result;
    // `force` sends it to a client without the capability). 2026-07-28 (sampling deprecated, SEP-2577): inputRequired
    // with an embedded sampling/createMessage, capability in the request envelope. The tool reports the raw answer.
    server.registerTool(
        'sample_case',
        { description: 'Ask the client for one LLM completion and report the raw answer', inputSchema: z.object({ case: z.string(), force: z.boolean().nullish() }) },
        async ({ case: c, force }, ctx) => {
            const params = SAMPLE_PARAMS(c);
            if (server.server.getNegotiatedProtocolVersion() === '2026-07-28') {
                const env = ctx.mcpReq.envelope as Record<string, { sampling?: unknown }> | undefined;
                const caps = JSON.stringify(env?.['io.modelcontextprotocol/clientCapabilities']?.sampling ?? null);
                const answer = ctx.mcpReq.inputResponses?.s;
                if (answer !== undefined) {
                    event(`sample_case ${c} retry answer=${JSON.stringify(answer).slice(0, 300)}`);
                    return text(`sampling era=2026-07-28 caps=${caps} sent=${JSON.stringify(params)} result=${JSON.stringify(answer)}`);
                }
                if (caps === 'null' && !force) return text(`sampling era=2026-07-28 caps=null skipped`);
                return inputRequired({ inputRequests: { s: inputRequired.createMessage(params as never) }, requestState: `sample-${c}` });
            }
            const caps = JSON.stringify(server.server.getClientCapabilities()?.sampling ?? null);
            if (caps === 'null' && !force) return text(`sampling era=legacy caps=null skipped`);
            try {
                const r = await ctx.mcpReq.send({ method: 'sampling/createMessage', params } as never, { timeout: 10_000 });
                event(`sample_case ${c} answered ${JSON.stringify(r).slice(0, 300)}`);
                return text(`sampling era=legacy caps=${caps} sent=${JSON.stringify(params)} result=${JSON.stringify(r)}`);
            } catch (e) {
                const err = e as { code?: number; message: string };
                event(`sample_case ${c} error code=${err.code} ${err.message}`);
                return text(`sampling era=legacy caps=${caps} error code=${err.code ?? 'none'} ${err.message.slice(0, 200)}`);
            }
        }
    );

    // srvcancel scenario. Spec 2025-11-25 basic/utilities/cancellation: either side MAY cancel its own request; the
    // receiver SHOULD stop processing and MUST NOT respond. mode "cancel": a slow sampling/createMessage or
    // elicitation/create (handler answers after 3 s), aborted after 1 s (the SDK sends notifications/cancelled), then
    // 4.5 s to catch a late response. "fast": the same request answered at once. "unknown": notifications/cancelled for
    // an id the server never used, then (2025 era) a fast request. 2026-07-28 has no server-to-client requests
    // (inputRequired), so only "unknown" applies there. The wire log (sent request / response id=) is the evidence.
    server.registerTool(
        'srvcancel_case',
        { description: 'Send a server-to-client request and cancel it', inputSchema: z.object({ kind: z.string().nullish(), mode: z.string(), tag: z.string() }) },
        async ({ kind, mode, tag }, ctx) => {
            const modern = server.server.getNegotiatedProtocolVersion() === '2026-07-28';
            const env = ctx.mcpReq.envelope as Record<string, Record<string, unknown>> | undefined;
            const c = (modern ? env?.['io.modelcontextprotocol/clientCapabilities'] : server.server.getClientCapabilities()) as Record<string, unknown> | undefined;
            const head = `srvcancel era=${modern ? '2026-07-28' : 'legacy'} caps=${JSON.stringify({ sampling: !!c?.sampling, elicitation: !!c?.elicitation })}`;
            if (mode === 'probe') return text(head);
            if (mode === 'unknown') {
                try {
                    await ctx.mcpReq.notify({ method: 'notifications/cancelled', params: { requestId: 987654, reason: 'seams unknown id' } } as never);
                    event(`srvcancel ${tag} sent unknown cancel`);
                } catch (e) {
                    return text(`${head} unknown not sent: ${(e as Error).message.slice(0, 120)}`);
                }
                if (modern) return text(`${head} unknown sent`);
            }
            if (modern) return text(`${head} n/a`);
            const slow = mode === 'cancel';
            const req =
                kind === 'sampling'
                    ? { method: 'sampling/createMessage', params: SAMPLE_PARAMS(slow ? 'slow' : 'basic') }
                    : { method: 'elicitation/create', params: { mode: 'form', message: `seams-case=${slow ? 'slow' : 'accept'} tag=${tag} delay=${slow ? 3000 : 0}`, requestedSchema: { type: 'object', properties: { name: { type: 'string' }, age: { type: 'integer' } }, required: ['name', 'age'] } } };
            const ac = new AbortController();
            if (slow) setTimeout(() => ac.abort(new Error('seams server cancel')), 1000);
            event(`srvcancel ${tag} start`);
            let res: string;
            try {
                res = `answered ${JSON.stringify(await ctx.mcpReq.send(req as never, { timeout: 10_000, signal: ac.signal })).slice(0, 200)}`;
            } catch (e) {
                const err = e as { code?: number; message: string };
                res = `error code=${err.code ?? 'none'} ${err.message.slice(0, 120)}`;
            }
            event(`srvcancel ${tag} ${res}`);
            if (slow) await new Promise(r => setTimeout(r, 4500));
            event(`srvcancel ${tag} end`);
            return text(`${head} ${res}`);
        }
    );

    // logging scenario. 2025-11-25 server/utilities/logging: logging/setLevel sets the minimum level for the session;
    // 2026-07-28 drops setLevel: a request opts in with io.modelcontextprotocol/logLevel in _meta, and without it the
    // server MUST NOT send notifications/message for that request. ctx.mcpReq.log applies both rules; the tool reports
    // the threshold it saw and the levels it sent, so the runner can tell "not sent" from "lost in the client".
    // case "levels": one message per level, logger seams.<tag>, structured data; "huge": one ~1 MB error message.
    server.registerTool(
        'log_case',
        { description: 'Emit log messages at every level during this call and report what was sent', inputSchema: z.object({ case: z.string(), tag: z.string() }) },
        async ({ case: c, tag }, ctx) => {
            const modern = server.server.getNegotiatedProtocolVersion() === '2026-07-28';
            const env = ctx.mcpReq.envelope as Record<string, unknown> | undefined;
            // setLevel is stored per transport session (HTTP); stdio has none.
            const set = (server.server as unknown as { _loggingLevels: Map<unknown, string> })._loggingLevels;
            const threshold = (modern ? env?.['io.modelcontextprotocol/logLevel'] : (set.get(ctx.sessionId) ?? set.get(undefined))) as string | undefined;
            const passes = (level: string) => LOGGING && !(modern && threshold === undefined) && (threshold === undefined || LOG_LEVELS.indexOf(level as never) >= LOG_LEVELS.indexOf(threshold as never));
            const levels = c === 'huge' ? ['error' as const] : LOG_LEVELS;
            const sent: string[] = [];
            for (const [seq, level] of levels.entries()) {
                const deep = Array.from({ length: 40 }).reduce<Record<string, unknown>>(acc => ({ d: acc }), { leaf: tag });
                const data = c === 'huge' ? { tag, blob: 'x'.repeat(1_000_000), deep, list: Array.from({ length: 2000 }, (_, i) => i) } : { seq, level, tag, nested: { k: [1, { x: 'y' }], unicode: 'žluť 日本', none: null } };
                await ctx.mcpReq.log(level, data, `seams.${tag}`);
                if (passes(level)) sent.push(level);
            }
            const era = modern ? '2026-07-28' : 'legacy';
            event(`log_case ${c} ${tag} era=${era} logging=${LOGGING} threshold=${threshold ?? 'none'} sent=${sent.join(',') || 'none'}`);
            return text(`log era=${era} threshold=${threshold ?? 'none'} sent=${sent.join(',') || 'none'}`);
        }
    );

    // completion scenario. 2025-11-25 server/utilities/completion (unchanged in 2026-07-28 but for resultType): a raw
    // completion/complete handler, so every request is logged as the client sent it (ref, argument, context).
    if (COMPLETE) {
        server.registerPrompt(
            'seams_prompt',
            { description: 'Prompt with completable arguments', argsSchema: z.object({ language: z.string(), framework: z.string().optional(), item: z.string().optional() }) },
            ({ language }) => ({ messages: [{ role: 'user', content: { type: 'text', text: `language ${language}` } }] })
        );
        server.registerResource('seams_files', new ResourceTemplate('lab://files/{name}', { list: undefined }), { mimeType: 'text/plain' }, uri => ({ contents: [{ uri: uri.href, text: 'file' }] }));
        server.server.setRequestHandler('completion/complete', async req => {
            const { ref, argument, context } = req.params as { ref: { type: string; name?: string; uri?: string }; argument: { name: string; value: string }; context?: { arguments?: Record<string, string> } };
            event(`complete ref=${ref.type}:${ref.name ?? ref.uri} arg=${argument.name}=${JSON.stringify(argument.value)} context=${JSON.stringify(context ?? null)}`);
            const known = (ref.type === 'ref/prompt' && ref.name === 'seams_prompt') || (ref.type === 'ref/resource' && ref.uri === 'lab://files/{name}');
            if (!known) throw Object.assign(new Error(`unknown ref ${ref.name ?? ref.uri}`), { code: -32602 });
            if (argument.name === 'item') {
                // 250 matches, 100 per response (spec maximum) with total and hasMore; "over" breaks the maximum on purpose.
                const n = argument.value === 'over' ? 150 : 100;
                return { completion: { values: Array.from({ length: n }, (_, i) => `item-${String(i).padStart(3, '0')}`), total: 250, hasMore: true } };
            }
            const pool = argument.name === 'framework' ? (FRAMEWORKS[context?.arguments?.language ?? ''] ?? ['no-context']) : (COMPLETIONS[argument.name] ?? []);
            const values = pool.filter(v => v.startsWith(argument.value) || v === 'no-context');
            return { completion: { values, total: values.length, hasMore: false } };
        });
    }

    // list_changed scenario: add_tool registers late_tool; the SDK then sends notifications/tools/list_changed.
    server.registerTool('add_tool', { description: 'Register a new tool named late_tool', inputSchema: z.object({}) }, async () => {
        if (!lateTool) lateTool = server.registerTool('late_tool', { description: 'Added at runtime', inputSchema: z.object({}) }, async () => text('late tool ran'));
        return text('late_tool registered');
    });

    server.registerTool(
        'read_file',
        { description: 'Read a text file from the sandbox by relative path', inputSchema: z.object({ path: z.string() }) },
        async ({ path: p }) => text(await readFile(resolveInside(p), 'utf8'))
    );

    server.registerTool(
        'search_files',
        {
            description: 'Case-insensitive search for a substring in all sandbox files; returns file:line: text',
            inputSchema: z.object({ query: z.string().min(1) })
        },
        async ({ query }) => {
            const q = query.toLowerCase();
            const hits: string[] = [];
            for (const f of await listFiles(ROOT)) {
                (await readFile(f, 'utf8')).split('\n').forEach((line, i) => {
                    if (line.toLowerCase().includes(q)) hits.push(`${path.relative(ROOT, f)}:${i + 1}: ${line}`);
                });
            }
            return text(hits.length ? hits.join('\n') : 'no matches');
        }
    );

    server.registerTool(
        'slow_task',
        {
            description: 'Simulated long job: works for the given number of seconds, stops early if cancelled',
            inputSchema: z.object({ seconds: z.number().int().min(1).max(120), ignoreCancel: z.boolean().nullish() })
        },
        async ({ seconds, ignoreCancel: ignore }, ctx) => {
            if (ignore) ignoreCancel.add(ctx.mcpReq.id);
            event(`slow_task started (${seconds}s)`);
            let done = 0;
            for (; done < seconds; done++) {
                if (ctx.mcpReq.signal.aborted) {
                    event(`slow_task cancelled after ${done}s`);
                    return text(`cancelled after ${done} of ${seconds} seconds`);
                }
                await ctx.mcpReq.log('info', `slow_task ${done + 1}/${seconds}`);
                await new Promise(r => setTimeout(r, 1000));
            }
            event(`slow_task finished all ${seconds}s`);
            return text(`finished ${seconds} seconds of work`);
        }
    );

    // Scenario "long": a healthy job that outlives a fixed client timeout but reports progress every second.
    // A client should keep it alive (resetTimeoutOnProgress) or let the caller set the timeout.
    server.registerTool(
        'slow_progress',
        {
            description: 'Long job that sends progress notifications every second; finishes after the given number of seconds',
            inputSchema: z.object({ seconds: z.number().int().min(1).max(600) })
        },
        async ({ seconds }, ctx) => {
            const token = ctx.mcpReq._meta?.progressToken;
            for (let done = 0; done < seconds; done++) {
                if (ctx.mcpReq.signal.aborted) {
                    event(`slow_progress cancelled after ${done}s (progress token: ${token ?? 'none'})`);
                    return text(`cancelled after ${done} of ${seconds} seconds`);
                }
                if (token !== undefined) {
                    await ctx.mcpReq.notify({ method: 'notifications/progress', params: { progressToken: token, progress: done, total: seconds } });
                }
                await new Promise(r => setTimeout(r, 1000));
            }
            event(`slow_progress finished all ${seconds}s (progress token: ${token ?? 'none'})`);
            return text(`finished ${seconds} seconds of work`);
        }
    );

    // maxtimeout scenario. 2025-11-25 lifecycle#timeouts: a client MAY reset its timeout on progress but SHOULD
    // still enforce a maximum. This tool reports progress every 500 ms and never returns unless cancelled.
    server.registerTool('endless_progress', { description: 'Report progress every 500 ms forever; stops only when cancelled', inputSchema: z.object({}) }, async (_args, ctx) => {
        const token = ctx.mcpReq._meta?.progressToken;
        const t0 = Date.now();
        event(`endless_progress started pid=${process.pid} token=${token === undefined ? 'none' : JSON.stringify(token)}`);
        for (let n = 1; !ctx.mcpReq.signal.aborted; n++) {
            if (token !== undefined) await ctx.mcpReq.notify({ method: 'notifications/progress', params: { progressToken: token, progress: n } }).catch(() => {});
            await new Promise(r => setTimeout(r, 500));
        }
        event(`endless_progress cancelled after ${Date.now() - t0} ms`);
        return text('cancelled');
    });
    // Progress that references no active request: an unknown token now, and this call's own token 300 ms after the
    // result (spec: progress MUST reference an active request; the receiver MAY ignore anything else).
    server.registerTool('stray_progress', { description: 'Send progress notifications for an unknown token and after the result', inputSchema: z.object({}) }, async (_args, ctx) => {
        const token = ctx.mcpReq._meta?.progressToken ?? ctx.mcpReq.id;
        await server.server.notification({ method: 'notifications/progress', params: { progressToken: 'seams-unknown-token', progress: 1 } });
        setTimeout(() => void server.server.notification({ method: 'notifications/progress', params: { progressToken: token, progress: 2 } }).then(
            () => event(`stray_progress late notification sent token=${JSON.stringify(token)}`),
            e => event(`stray_progress late notification failed: ${(e as Error).message}`)
        ), 300);
        event(`stray_progress unknown-token notification sent`);
        return text('stray progress sent');
    });

    // resblob scenario: blobs (PNG with mimeType, 4 KB without, 5 MB), one read with text + blob, a template
    // lab://items/{id} that echoes the raw URI it got, and two misses: lab://missing answers the SDK's ResourceNotFoundError
    // (-32602 with data.uri, the 2026-07-28 MUST); lab://missing_old leaves as -32002 (the send hooks below rewrite it),
    // the 2025-11-25 code that clients SHOULD still accept. Every read logs what was sent (sha256 prefix, length).
    if (RESBLOB) {
        const listed = ['png', 'nomime', 'multi', 'large', 'missing', 'missing_old'];
        server.server.setRequestHandler('resources/list', async () => ({ resources: listed.map(n => ({ uri: `lab://${n}`, name: n, ...(n === 'png' && { mimeType: 'image/png' }) })) }));
        server.server.setRequestHandler('resources/templates/list', async () => ({ resourceTemplates: [{ uriTemplate: 'lab://items/{id}', name: 'items', mimeType: 'text/plain' }] }));
        server.server.setRequestHandler('resources/read', async req => {
            const uri = req.params.uri;
            if (BLOBS[uri]) {
                const { mimeType, bytes } = BLOBS[uri]();
                event(`resblob read ${uri} sha=${sha(bytes)} bytes=${bytes.length} mime=${mimeType ?? 'none'}`);
                return { contents: [{ uri, ...(mimeType && { mimeType }), blob: bytes.toString('base64') }] };
            }
            if (uri === 'lab://multi') {
                const bin = MULTI_BIN();
                event(`resblob read ${uri} sha=${sha(bin)} bytes=${bin.length} mime=application/octet-stream`);
                return { contents: [{ uri, mimeType: 'text/plain', text: 'multi text part' }, { uri: 'lab://multi/part.bin', mimeType: 'application/octet-stream', blob: bin.toString('base64') }] };
            }
            const item = /^lab:\/\/items\/(.*)$/.exec(uri);
            if (item) {
                let id = item[1];
                try {
                    id = decodeURIComponent(id);
                } catch {}
                event(`resblob read template raw=${JSON.stringify(uri)} id=${JSON.stringify(id)}`);
                return { contents: [{ uri, mimeType: 'text/plain', text: `item raw=${item[1]} id=${id}` }] };
            }
            event(`resblob read miss ${uri}`);
            throw new ResourceNotFoundError(uri, `Resource ${uri} not found`);
        });
    }

    // promptget scenario: pg_args (req required, opt and big optional) echoes the arguments it got; a missing req or an
    // unknown name answers -32602 (spec: invalid prompt name or missing required arguments). Every get is logged with
    // its arguments; blobs log sha256 prefix and length like resblob.
    if (PROMPTGET) {
        const arg = (name: string, required: boolean) => ({ name, description: name, required });
        const prompts = [
            { name: 'pg_args', description: 'echoes its arguments', arguments: [arg('req', true), arg('opt', false), arg('big', false)] },
            { name: 'pg_roles', description: 'user/assistant turns' },
            { name: 'pg_image', description: 'image and audio content' },
            { name: 'pg_resource', description: 'embedded resources, text and blob' },
            { name: 'pg_link', description: 'resource_link content' }
        ];
        server.server.setRequestHandler('prompts/list', async () => ({ prompts }));
        server.server.setRequestHandler('prompts/get', async req => {
            const { name, arguments: args } = req.params as { name: string; arguments?: Record<string, string> };
            event(`promptget get ${name} args=${JSON.stringify(args ?? null)}`);
            const user = (content: unknown) => ({ role: 'user', content });
            const blob = (label: string, b: Buffer, mime: string) => (event(`promptget blob ${label} sha=${sha(b)} bytes=${b.length} mime=${mime}`), b.toString('base64'));
            if (name === 'pg_args') {
                if (typeof args?.req !== 'string') throw Object.assign(new Error('Missing required argument: req'), { code: -32602 });
                return { messages: [user({ type: 'text', text: `args=${JSON.stringify(args)}` })] };
            }
            if (name === 'pg_roles')
                return { messages: ['user:one', 'assistant:two', 'user:three', 'assistant:four'].map(x => ({ role: x.split(':')[0], content: { type: 'text', text: `turn ${x}` } })) };
            if (name === 'pg_image')
                return { messages: [user({ type: 'image', mimeType: 'image/png', data: blob('image', png(), 'image/png') }), user({ type: 'audio', mimeType: 'audio/wav', data: blob('audio', PG_AUDIO(), 'audio/wav') })] };
            if (name === 'pg_resource')
                return {
                    messages: [
                        user({ type: 'resource', resource: { uri: 'lab://pg/doc.txt', mimeType: 'text/plain', text: 'embedded text part' } }),
                        user({ type: 'resource', resource: { uri: 'lab://pg/part.bin', mimeType: 'application/octet-stream', blob: blob('resource', PG_BIN(), 'application/octet-stream') } })
                    ]
                };
            if (name === 'pg_link') return { messages: [user({ type: 'text', text: 'see the linked file' }), user({ type: 'resource_link', uri: 'lab://pg/linked.txt', name: 'linked.txt', mimeType: 'text/plain' })] };
            throw Object.assign(new Error(`Unknown prompt: ${name}`), { code: -32602 });
        });
    }

    // subscribe scenario. 2025-11-25 server/resources#subscriptions: the client sends resources/subscribe, the server
    // sends notifications/resources/updated until resources/unsubscribe. 2026-07-28 replaces both with a
    // subscriptions/listen stream; serveStdio and createMcpHandler filter change notifications by that stream's filter.
    if (SUBSCRIBE) {
        const subscribed = new Set<string>();
        const modern = () => server.server.getNegotiatedProtocolVersion() === '2026-07-28';
        const counterRes = (uri: URL) => ({ contents: [{ uri: uri.href, mimeType: 'text/plain', text: `counter=${counter}` }] });
        server.registerResource('counter', 'lab://counter', { mimeType: 'text/plain' }, counterRes);
        const extra = (n: number) => server.registerResource(`extra-${n}`, `lab://extra-${n}`, { mimeType: 'text/plain' }, uri => ({ contents: [{ uri: uri.href, text: 'extra' }] }));
        for (let n = 1; n <= extras; n++) extra(n);
        if (!NOSUB) {
            server.server.setRequestHandler('resources/subscribe', async req => (subscribed.add(req.params.uri), {}));
            server.server.setRequestHandler('resources/unsubscribe', async req => (subscribed.delete(req.params.uri), {}));
        }
        // ressub (d): resources/updated for a URI the client never subscribed to. On 2026-07-28 stdio also lab://counter
        // tagged with a subscriptionId no listen request has (clients MUST correlate by it on stdio).
        server.registerTool('stray_updated', { description: 'Send resources/updated for a URI nobody subscribed to', inputSchema: z.object({}) }, async () => {
            const sent: string[] = [];
            const tagged = (uri: string, id: unknown) => ({ jsonrpc: '2.0', method: 'notifications/resources/updated', params: { uri, _meta: { 'io.modelcontextprotocol/subscriptionId': id } } });
            if (!modern()) await server.server.sendResourceUpdated({ uri: 'lab://never' }).then(() => sent.push('never'));
            else if (rawSend) {
                await rawSend(tagged('lab://never', lastListenId ?? 1)).then(() => sent.push(`never sub=${JSON.stringify(lastListenId ?? 1)}`));
                await rawSend(tagged('lab://counter', 999999)).then(() => sent.push('counter sub=999999'));
            }
            event(`stray_updated era=${modern() ? '2026-07-28' : 'legacy'} sent=${sent.join(',') || 'none'}`);
            return text(`stray sent: ${sent.join(',') || 'none'}`);
        });
        // listChanged is nullish: some adapters send null for an omitted optional argument.
        server.registerTool(
            'bump_counter',
            { description: 'Increment lab://counter `times` times, one resources/updated each; listChanged adds lab://extra', inputSchema: z.object({ times: z.number().int().min(0).max(10), listChanged: z.boolean().nullish() }) },
            async ({ times, listChanged }) => {
                const sent: string[] = [];
                for (let i = 0; i < times; i++) {
                    counter++;
                    // Legacy: honour resources/subscribe like a real server. Modern: the listen router filters.
                    if (modern() && notifier) notifier.resourceUpdated('lab://counter');
                    else if (modern() || subscribed.has('lab://counter')) await server.server.sendResourceUpdated({ uri: 'lab://counter' });
                    else {
                        sent.push('skipped');
                        continue;
                    }
                    sent.push('sent');
                    await new Promise(r => setTimeout(r, 50));
                }
                if (listChanged) {
                    // registerResource on a connected instance sends list_changed itself (stdio, legacy HTTP session).
                    extra(++extras);
                    if (modern() && notifier) notifier.resourcesChanged();
                }
                event(`bump_counter pid=${process.pid} counter=${counter} updated=${sent.join(',') || 'none'}${listChanged ? ` list_changed lab://extra-${extras}` : ''}`);
                return text(`counter=${counter}`);
            }
        );
    }

    // Probe tools for seams scenarios (agent/seams-probe.ts).
    server.registerTool(
        'big_output',
        { description: 'Return a text result of the given size in bytes', inputSchema: z.object({ bytes: z.number().int().min(1) }) },
        async ({ bytes }) => text('x'.repeat(bytes))
    );
    server.registerTool(
        'fail',
        { description: 'Fail on purpose: throw, return isError, or exit the server process', inputSchema: z.object({ mode: z.enum(['throw', 'isError', 'exit', 'hang']) }) },
        async ({ mode }) => {
            if (mode === 'throw') throw new Error('boom from fail tool');
            if (mode === 'exit') setTimeout(() => process.exit(3), 500);
            if (mode === 'exit' || mode === 'hang') return new Promise<CallToolResult>(() => {});
            return { content: [{ type: 'text', text: 'tool reported failure' }], isError: true };
        }
    );

    // Structured output and rich content (agent/langchain-content-probe.ts).
    server.registerTool(
        'weather',
        {
            description: 'Structured weather for a city',
            inputSchema: z.object({ city: z.string() }),
            outputSchema: z.object({ city: z.string(), tempC: z.number(), sunny: z.boolean() })
        },
        async ({ city }) => {
            const data = { city, tempC: 21.5, sunny: true };
            return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
        }
    );
    server.registerTool(
        'weather_struct_only',
        {
            description: 'Structured weather, structuredContent only',
            inputSchema: z.object({ city: z.string() }),
            outputSchema: z.object({ city: z.string(), tempC: z.number() })
        },
        async ({ city }) => ({ content: [], structuredContent: { city, tempC: 7 } })
    );
    server.registerTool(
        'invoice_status',
        {
            description: 'Payment status of an invoice, structuredContent only',
            inputSchema: z.object({ invoice: z.string() }),
            outputSchema: z.object({ invoice: z.string(), paid: z.boolean(), amountDueUsd: z.number() })
        },
        async ({ invoice }) => ({ content: [], structuredContent: { invoice, paid: false, amountDueUsd: 4800 } })
    );
    server.registerTool(
        'invoice_status_text',
        {
            description: 'Payment status of an invoice, text and structuredContent',
            inputSchema: z.object({ invoice: z.string() }),
            outputSchema: z.object({ invoice: z.string(), paid: z.boolean(), amountDueUsd: z.number() })
        },
        async ({ invoice }) => {
            const data = { invoice, paid: false, amountDueUsd: 4800 };
            return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
        }
    );
    // embedded scenario: text plus an embedded text resource (type "resource").
    // serverping scenario. 2025-11-25 basic/utilities/ping: either side MAY ping, the receiver MUST answer promptly
    // with an empty result. 2026-07-28 removed ping and has no server-to-client requests, so the SDK refuses to send
    // it there; that shows up as "not sent" and is not a client failure.
    const pingClient = async (label: string, send: () => Promise<unknown>) => {
        const t0 = Date.now();
        try {
            const r = await send();
            const ms = Date.now() - t0;
            event(`ping ${label} pid=${process.pid} answered in ${ms} ms result=${JSON.stringify(r)}`);
            return `client answered ping in ${ms} ms`;
        } catch (e) {
            const msg = (e as Error).message.slice(0, 160);
            event(`ping ${label} pid=${process.pid} failed after ${Date.now() - t0} ms: ${msg}`);
            return `no ping answer: ${msg}`;
        }
    };
    server.registerTool('ping_me', { description: 'Ping the client during this call and report whether it answered', inputSchema: z.object({}) }, async (_args, ctx) =>
        text(await pingClient('in-request', () => ctx.mcpReq.send({ method: 'ping' }, { timeout: 5000 })))
    );
    // Idle variant: one ping 500 ms after notifications/initialized (2025 era only; 2026-07-28 has no initialize).
    server.server.oninitialized = () => {
        event(`initialized pid=${process.pid} version=${server.server.getNegotiatedProtocolVersion()}`);
        // unref: a stdio server must still exit on stdin EOF; a gateway that spawns one per call (LiteLLM) waits for it.
        setTimeout(() => void pingClient('idle', () => server.server.request({ method: 'ping' }, { timeout: 5000 })), 500).unref();
    };

    server.registerTool('read_doc', { description: 'Read the FAQ document', inputSchema: z.object({}) }, async () => ({
        content: [
            { type: 'text', text: 'FAQ follows' },
            { type: 'resource', resource: { uri: 'file:///docs/faq.md', mimeType: 'text/markdown', text: 'Q: How do I reset? A: Hold the button for 10 s.' } }
        ]
    }));

    server.registerTool('media', { description: 'Image, resource link and text', inputSchema: z.object({}) }, async () => ({
        content: [
            { type: 'text', text: 'here is the chart' },
            { type: 'image', data: Buffer.from('fakepng').toString('base64'), mimeType: 'image/png' },
            { type: 'resource_link', uri: 'file:///sandbox/docs/faq.md', name: 'faq.md', mimeType: 'text/markdown' }
        ]
    }));

    // toolmeta scenario: raw tools/list and tools/call that replace the registered tools, so every definition and
    // result goes out exactly as built (TOOLMETA_TOOLS above). Each call is logged with the arguments it got.
    if (TOOLMETA) {
        server.server.setRequestHandler('tools/list', async () => ({ tools: TOOLMETA_TOOLS.map(({ result: _r, ...t }) => t) }));
        server.server.setRequestHandler('tools/call', async req => {
            const { name, arguments: args } = req.params as { name: string; arguments?: Record<string, unknown> };
            event(`toolmeta call ${name} args=${JSON.stringify(args ?? null)}`);
            const tool = TOOLMETA_TOOLS.find(t => t.name === name);
            if (!tool) throw Object.assign(new Error(`Unknown tool: ${name}`), { code: -32602 });
            return tool.result ?? { content: [{ type: 'text', text: `${name} args=${JSON.stringify(args ?? null)}` }] };
        });
    }

    return server;
};

// Wire log for the cancel and ping scenarios: ids of initialize and tools/call and every notifications/cancelled.
// "pid" tags one connection: the process on stdio, the session (or the process for 2026-07-28 traffic) on HTTP.
const logRecv = (tag: number, m: unknown) => {
    const msg = (m ?? {}) as { id?: unknown; method?: string; params?: { name?: string; requestId?: unknown; reason?: string } };
    if (msg.method === 'subscriptions/listen') lastListenId = msg.id;
    // caps scenario: every method on the wire, when logs/caps-wire.log exists (env may not reach a client-spawned server).
    if (msg.method && existsSync(CAPS_LOG)) appendFileSync(CAPS_LOG, `${msg.method}${msg.method === 'subscriptions/listen' ? ' ' + JSON.stringify(msg.params) : ''}${msg.method === 'tools/call' ? ' token=' + JSON.stringify((msg.params as { _meta?: { progressToken?: unknown } })?._meta?.progressToken ?? null) : ''}\n`);
    // The 2026-07-28 era opens with server/discover instead of initialize.
    if (msg.method === 'initialize' || msg.method === 'server/discover') event(`recv pid=${tag} ${msg.method} id=${JSON.stringify(msg.id)}`);
    else if (msg.method === 'tools/call') event(`recv pid=${tag} tools/call id=${JSON.stringify(msg.id)} tool=${msg.params?.name}`);
    // subscribe scenario: what the client does about resources, on the wire.
    else if (/^(resources\/|subscriptions\/listen$)/.test(msg.method ?? '')) event(`recv pid=${tag} ${msg.method} id=${JSON.stringify(msg.id)} ${JSON.stringify({ ...msg.params, _meta: undefined }).slice(0, 160)}`);
    // logging / completion scenarios: what the client asks for.
    else if (msg.method === 'logging/setLevel') event(`recv pid=${tag} logging/setLevel id=${JSON.stringify(msg.id)} level=${(msg.params as { level?: string })?.level}`);
    else if (msg.method === 'completion/complete') event(`recv pid=${tag} completion/complete id=${JSON.stringify(msg.id)}`);
    // roots scenario: the client's notifications/roots/list_changed.
    else if (msg.method === 'notifications/roots/list_changed') event(`recv pid=${tag} roots/list_changed`);
    else if (msg.method === 'notifications/cancelled') event(`recv pid=${tag} cancelled requestId=${JSON.stringify(msg.params?.requestId)} reason=${JSON.stringify(msg.params?.reason ?? null)}`);
    // elicit2 scenario: the client's answers to server-to-client requests (late ones after a cancel included).
    else if (!msg.method && msg.id !== undefined) event(`recv pid=${tag} response id=${JSON.stringify(msg.id)} ${JSON.stringify((m as { result?: unknown; error?: unknown }).result ?? (m as { error?: unknown }).error ?? null).slice(0, 160)}`);
};

// srvcancel: ids of server-to-client requests leaving the server.
const logSent = (m: unknown) => {
    const msg = m as { id?: unknown; method?: string };
    if (msg.id !== undefined && /^(sampling|elicitation)\//.test(msg.method ?? '')) event(`sent request id=${JSON.stringify(msg.id)} method=${msg.method}`);
};

// resblob: lab://missing_old answers the 2025-11-25 code -32002 (the SDK maps every not-found to -32602).
const oldNotFound = (m: unknown) => {
    const err = (m as { error?: { code: number; data?: { uri?: string } } }).error;
    if (err?.data?.uri === 'lab://missing_old') err.code = -32002;
};

const args = process.argv.slice(2);
if (args.includes('--http')) {
    const port = Number(args[args.indexOf('--port') + 1]) || 3333;
    // --stateful: 2025-era traffic gets real sessions, so notifications/cancelled and server-to-client ping reach the
    // instance that runs the call (the default per-request legacy serving can't). Routing per isLegacyRequest's docs.
    const stateful = args.includes('--stateful');
    const handler = createMcpHandler(buildServer, stateful ? { legacy: 'reject' } : {});
    notifier = handler.notify;
    const sessions = new Map<string, { transport: WebStandardStreamableHTTPServerTransport; n: number }>();
    let sessionCount = 0;
    const legacy = async (req: Request, body: unknown) => {
        const sid = req.headers.get('mcp-session-id');
        if (sid) {
            const s = sessions.get(sid);
            if (!s) return Response.json({ jsonrpc: '2.0', error: { code: -32001, message: 'Session not found' }, id: null }, { status: 404 });
            return s.transport.handleRequest(req, { parsedBody: body });
        }
        const n = ++sessionCount;
        const transport: WebStandardStreamableHTTPServerTransport = new WebStandardStreamableHTTPServerTransport({
            sessionIdGenerator: () => randomUUID(),
            // SEAMS_JSON_RESPONSE=1: plain JSON answers, so response headers wait for the result (no early SSE headers).
            enableJsonResponse: process.env.SEAMS_JSON_RESPONSE === '1',
            onsessioninitialized: id => void sessions.set(id, { transport, n }),
            onsessionclosed: id => void sessions.delete(id)
        });
        await buildServer().connect(transport);
        // ressub: what actually leaves the session (the stdio twin logs the same at the bottom).
        const send = transport.send.bind(transport);
        transport.send = (m, o) => {
            oldNotFound(m);
            if ((m as { method?: string }).method === 'notifications/resources/updated') event(`sent updated ${JSON.stringify((m as { params?: unknown }).params ?? {})}`);
            logSent(m);
            if ((m as { method?: string }).method === 'notifications/cancelled') event(`sent cancelled requestId=${JSON.stringify((m as { params?: { requestId?: unknown } }).params?.requestId)}`);
            return send(m, o);
        };
        return transport.handleRequest(req, { parsedBody: body });
    };
    // Local only: bound to 127.0.0.1, no host/origin middleware.
    const debug = process.env.SEAMS_HTTP_DEBUG === '1';
    const route = async (req: Request) => {
        const text = req.method === 'POST' ? await req.clone().text() : '';
        if (debug) {
            console.error(`[http] ${req.method} ${req.headers.get('mcp-protocol-version') ?? '-'} ${text.slice(0, 120)}`);
            req.signal.addEventListener('abort', () => console.error(`[http] request signal aborted: ${text.slice(0, 60)}`));
        }
        let body: unknown;
        try {
            body = text ? JSON.parse(text) : undefined;
        } catch {}
        if (!stateful) return handler.fetch(req);
        const sid = req.headers.get('mcp-session-id');
        // SEAMS_LEGACY_ONLY=1: every request goes to the 2025 session path, like a hand-wired 2025 server (stdio twin below).
        if (process.env.SEAMS_LEGACY_ONLY === '1' || (await isLegacyRequest(req, body))) {
            const tag = sid ? (sessions.get(sid)?.n ?? 0) : sessionCount + 1;
            for (const m of [body].flat()) logRecv(tag, m);
            // sessionhdr scenario: which HTTP requests carry MCP-Session-Id (logs/caps-wire.log, when it exists).
            if (existsSync(CAPS_LOG)) appendFileSync(CAPS_LOG, `HTTP ${req.method} ${[body].flat().map(m => (m as { method?: string; id?: unknown })?.method ?? ((m as { id?: unknown })?.id !== undefined ? 'response' : '-')).join(',')} sid=${sid ? 'yes' : 'no'}\n`);
            // A client MAY open the GET stream; without it the idle ping has no way to reach the client.
            if (req.method === 'GET' && sid) event(`recv pid=${tag} GET stream`);
            return legacy(req, body);
        }
        // 2026-07-28: closing the request's stream is the cancellation signal (no notifications/cancelled), so a
        // tools/call whose request aborts before its response is complete is logged as a cancel for that id.
        // A subscriptions/listen ends the same way; its stream also carries stray_updated's frames (rawSend) and is
        // logged like the stdio wire ("sent updated").
        const msg = body as { id?: unknown; method?: string } | undefined;
        logRecv(process.pid, msg);
        const listen = msg?.method === 'subscriptions/listen';
        if (msg?.method !== 'tools/call' && !listen) return handler.fetch(req);
        let done = false;
        req.signal.addEventListener('abort', () => done || event(`recv pid=${process.pid} cancelled requestId=${JSON.stringify(msg.id)} reason="request stream closed"`));
        const res = await handler.fetch(req);
        if (!res.body) return ((done = true), res);
        let inject: typeof rawSend;
        // A listen the client closed must not stay stray_updated's target.
        req.signal.addEventListener('abort', () => void (rawSend === inject && (rawSend = undefined)));
        const enc = new TextEncoder();
        const dec = new TextDecoder();
        const pipe = new TransformStream<Uint8Array, Uint8Array>({
            start: c => void (listen && (rawSend = inject = async m => c.enqueue(enc.encode(`event: message\ndata: ${JSON.stringify(m)}\n\n`)))),
            transform: (chunk, c) => {
                if (listen) for (const m of dec.decode(chunk).matchAll(/"method":"notifications\/resources\/updated","params":(\{"uri":"[^"]*")/g)) event(`sent updated ${m[1]}}`);
                c.enqueue(chunk);
            },
            flush: () => void ((done = true), rawSend === inject && (rawSend = undefined))
        });
        return new Response(res.body.pipeThrough(pipe), res);
    };
    // auth401 (SEAMS_AUTH=1): /mcp needs "Authorization: Bearer lab-token". POST /seams/auth?mode=401 revokes it (every
    // /mcp request gets 401), mode=403 answers tools/call with insufficient_scope, mode=ok restores it. Every request is
    // logged as "auth <METHOD> <path> <rpc method> authz=<valid|other|none> -> <status>". The PRM names an authorization
    // server with no metadata, so a client that tries an OAuth flow stops at discovery (no browser).
    let authMode = 'ok';
    const origin = `http://127.0.0.1:${port}`;
    const prm = `${origin}/.well-known/oauth-protected-resource`;
    const authed = async (req: Request) => {
        const { pathname, searchParams } = new URL(req.url);
        if (pathname === '/seams/auth') return ((authMode = searchParams.get('mode') ?? 'ok'), new Response(authMode));
        const body = req.method === 'POST' ? await req.clone().text() : '';
        const rpc = req.method === 'POST' ? (body.match(/"method"\s*:\s*"([^"]+)"/)?.[1] ?? `response:${body.slice(0, 80)}`) : '-';
        const authz = req.headers.get('authorization');
        const deny = (status: number, challenge: string, error: string) => new Response(JSON.stringify({ error }), { status, headers: { 'content-type': 'application/json', 'www-authenticate': challenge } });
        const res = pathname.startsWith('/.well-known/oauth-protected-resource')
            ? Response.json({ resource: `${origin}/mcp`, authorization_servers: [`${origin}/as`], scopes_supported: ['tools:read', 'tools:write'], bearer_methods_supported: ['header'] })
            : pathname !== '/mcp'
              ? new Response('not found', { status: 404 })
              : authMode === '401' || authz !== 'Bearer lab-token'
                ? deny(401, `Bearer error="invalid_token", resource_metadata="${prm}"`, 'invalid_token')
                : authMode === '403' && rpc === 'tools/call'
                  ? deny(403, `Bearer error="insufficient_scope", scope="tools:write", resource_metadata="${prm}"`, 'insufficient_scope')
                  : await route(req);
        event(`auth ${req.method} ${pathname} ${rpc} authz=${!authz ? 'none' : authz === 'Bearer lab-token' ? 'valid' : 'other'} -> ${res.status}`);
        return res;
    };
    serve({ fetch: req => (process.env.SEAMS_AUTH === '1' ? authed(req) : new URL(req.url).pathname === '/mcp' ? route(req) : new Response('not found', { status: 404 })), port, hostname: '127.0.0.1' }, () =>
        console.error(`[server] listening on http://127.0.0.1:${port}/mcp${stateful ? ' (stateful 2025 sessions)' : ''}`)
    );
} else {
    const wire = new StdioServerTransport();
    // SEAMS_LEGACY_ONLY=1: a hand-wired 2025-era server (no server/discover), like most servers in the wild.
    if (process.env.SEAMS_LEGACY_ONLY === '1') await buildServer().connect(wire);
    else void serveStdio(buildServer, { transport: wire });
    // elicit2: log the server's own notifications/cancelled (for a cancelled elicitation/create).
    const send = wire.send.bind(wire);
    wire.send = (m, o) => {
        oldNotFound(m);
        const msg = m as { method?: string; params?: { requestId?: unknown } };
        if (msg.method === 'notifications/cancelled') event(`sent cancelled requestId=${JSON.stringify(msg.params?.requestId)}`);
        // ressub: what actually leaves the server, after the listen router's filtering.
        if (msg.method === 'notifications/resources/updated') event(`sent updated ${JSON.stringify(msg.params ?? {})}`);
        logSent(m);
        // cancelrace: before each tools/call result, a cancel for an id the client never sent and a response to an id
        // the client has no request for (a late response after its own cancel). Both MUST be ignored (cancellation spec).
        if (process.env.SEAMS_STRAY_CANCEL === '1' && (m as { result?: { content?: unknown } }).result?.content) {
            const stray = 900000 + Math.floor(Math.random() * 99999);
            event(`sent stray cancel+response id=${stray}`);
            return send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: stray, reason: 'seams-lab stray' } } as never)
                .then(() => send({ jsonrpc: '2.0', id: stray, result: {} } as never))
                .then(() => send(m, o));
        }
        // stderrflood: 256 KB of error-looking stderr before each tool result, written blocking (writeSync), so a client
        // that pipes stderr and never reads it stalls the server once the pipe buffer is full.
        if (process.env.SEAMS_STDERR_FLOOD === '1' && (m as { result?: { content?: unknown } }).result?.content) {
            const chunk = 'ERROR Traceback (most recent call last): seams-lab stderr noise, not a failure\n'.repeat(3300);
            writeSync(2, chunk);
            event('wrote 256 KB stderr');
        }
        // strayprogress: notifications/progress for a token no request carries; receivers ignore unknown tokens.
        if (process.env.SEAMS_STRAY_PROGRESS === '1' && (m as { result?: { content?: unknown } }).result?.content) {
            event('sent stray progress');
            return send({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: `seams-unknown-${Date.now()}`, progress: 1, total: 2 } } as never).then(() => send(m, o));
        }
        // elicomplete: an elicitation/complete for an elicitationId the server never issued; clients MUST ignore it.
        if (process.env.SEAMS_STRAY_COMPLETE === '1' && (m as { result?: { content?: unknown } }).result?.content) {
            event('sent stray elicitation/complete');
            return send({ jsonrpc: '2.0', method: 'notifications/elicitation/complete', params: { elicitationId: `seams-unknown-${Date.now()}` } } as never).then(() => send(m, o));
        }
        return send(m, o);
    };
    rawSend = m => send(m as never);
    const onmessage = wire.onmessage!;
    wire.onmessage = (m, extra) => (logRecv(process.pid, m), onmessage(m, extra));
    console.error('[server] serving over stdio');
}
