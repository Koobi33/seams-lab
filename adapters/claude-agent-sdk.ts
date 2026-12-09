// Claude Agent SDK (@anthropic-ai/claude-agent-sdk) has no public call for one MCP tool, so the adapter plays the
// model: a local Anthropic Messages endpoint (ANTHROPIC_BASE_URL) answers each turn with the tool_use blocks the
// runner asked for and reads the tool_result blocks from the next request. The SDK runs its bundled CLI against it.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

type Pending = { id: string; name: string; args: Record<string, unknown>; resolve: (v: unknown) => void; reject: (e: Error) => void };
type UserMsg = { type: 'user'; message: { role: 'user'; content: string }; parent_tool_use_id: null; session_id: string };

// server: an options.mcpServers entry (stdio or http); it is registered as "lab", so tools are mcp__lab__<name>.
// servers (dupname scenario): several options.mcpServers entries instead of "lab"; call() then takes the full mcp__<server>__<tool> name.
export async function claudeAgentClient(server: Record<string, unknown>, env: Record<string, string>, version: string, onElicitation?: (p: { message?: string; mode?: string }) => Promise<unknown>, servers?: Record<string, Record<string, unknown>>) {
    const queue: Pending[] = [];
    const inFlight = new Map<string, Pending>();
    let waiting: ServerResponse | null = null;
    let modelTools: { name?: string }[] = [];
    let closing = false;
    let nextId = 1;

    const sse = (res: ServerResponse, blocks: Record<string, unknown>[], stop: string) => {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const ev = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
        ev('message_start', { message: { id: `msg_${nextId++}`, type: 'message', role: 'assistant', model: 'fake', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
        blocks.forEach((b, index) => {
            if (b.type === 'tool_use') {
                ev('content_block_start', { index, content_block: { ...b, input: {} } });
                ev('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } });
            } else {
                ev('content_block_start', { index, content_block: { type: 'text', text: '' } });
                ev('content_block_delta', { index, delta: { type: 'text_delta', text: b.text } });
            }
            ev('content_block_stop', { index });
        });
        ev('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } });
        ev('message_stop', {});
        res.end();
    };

    // Answer the parked request with every queued call (several queued calls go out as parallel tool_use blocks).
    const flush = () => {
        if (!waiting) return;
        const res = waiting;
        if (queue.length) {
            const calls = queue.splice(0);
            for (const c of calls) inFlight.set(c.id, c);
            waiting = null;
            sse(res, calls.map(c => ({ type: 'tool_use', id: c.id, name: c.name.startsWith('mcp__') ? c.name : `mcp__lab__${c.name}`, input: c.args })), 'tool_use');
        } else if (closing) {
            waiting = null;
            sse(res, [{ type: 'text', text: 'done' }], 'end_turn');
        }
    };

    const http = createServer(async (req: IncomingMessage, res: ServerResponse) => {
        if (process.env.SEAMS_DEBUG) console.error('[fake-model]', req.method, req.url);
        let body = '';
        for await (const chunk of req) body += chunk;
        const url = req.url ?? '';
        if (url.includes('count_tokens')) {
            res.writeHead(200, { 'content-type': 'application/json' });
            return res.end(JSON.stringify({ input_tokens: 100 }));
        }
        if (!/\/v1\/messages(\?|$)/.test(url)) {
            res.writeHead(200, { 'content-type': 'application/json' });
            return res.end('{}');
        }
        const json = JSON.parse(body || '{}') as { tools?: { name?: string }[]; messages?: { role: string; content?: unknown }[] };
        const ours = json.tools?.filter(t => t.name?.startsWith(servers ? 'mcp__' : 'mcp__lab__')) ?? [];
        // Side requests without our tools (titles, summaries) get a plain answer right away.
        if (!ours.length) return sse(res, [{ type: 'text', text: 'seams-lab' }], 'end_turn');
        modelTools = ours;
        for (const m of json.messages ?? []) {
            if (m.role !== 'user' || !Array.isArray(m.content)) continue;
            for (const b of m.content as { type: string; tool_use_id?: string; content?: unknown; is_error?: boolean }[]) {
                if (b.type !== 'tool_result' || !b.tool_use_id || !inFlight.has(b.tool_use_id)) continue;
                const p = inFlight.get(b.tool_use_id)!;
                inFlight.delete(b.tool_use_id);
                p.resolve({ ...(b.is_error && { isError: true }), content: b.content });
            }
        }
        waiting = res;
        // The CLI aborts the request on interrupt.
        res.on('close', () => waiting === res && !res.writableEnded && (waiting = null));
        flush();
    });
    await new Promise<void>(r => http.listen(0, '127.0.0.1', r));
    const port = (http.address() as { port: number }).port;

    // Streaming input: a new user message starts a turn when calls arrive and no turn is running (after an interrupt).
    const inbox: UserMsg[] = [];
    let wake: (() => void) | null = null;
    const say = (content: string) => (inbox.push({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, session_id: '' }), wake?.());
    async function* prompt() {
        while (!closing) {
            if (inbox.length) yield inbox.shift()!;
            else await new Promise<void>(r => (wake = r));
        }
    }
    let turn = true;
    say('Run the tools you are asked to.');

    const { query } = await import('@anthropic-ai/claude-agent-sdk');
    const root = mkdtempSync(path.join(tmpdir(), 'seams-claude-'));
    const q = query({
        prompt: prompt(),
        options: {
            cwd: env.SEAMS_ROOTS_DIR ?? root,
            model: 'claude-sonnet-4-5',
            maxTurns: 10000,
            // No user, project or local settings (hooks, plugins, MCP servers from the host machine).
            settingSources: [],
            strictMcpConfig: true,
            tools: [],
            mcpServers: (servers as never) ?? { lab: { ...server, alwaysLoad: true, ...(env.SEAMS_TIMEOUT_MS && { timeout: Number(env.SEAMS_TIMEOUT_MS) }) } as never },
            permissionMode: 'bypassPermissions',
            allowDangerouslySkipPermissions: true,
            allowedTools: servers ? Object.keys(servers).map(k => `mcp__${k}`) : ['mcp__lab'],
            ...(onElicitation && { onElicitation: (r: { message?: string; mode?: string }) => onElicitation(r) as never }),
            env: {
                ...process.env,
                CLAUDE_CONFIG_DIR: root,
                ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`,
                ANTHROPIC_API_KEY: 'fake',
                CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
                DISABLE_TELEMETRY: '1',
                DISABLE_AUTOUPDATER: '1'
            } as Record<string, string>,
            stderr: (d: string) => process.env.SEAMS_DEBUG && process.stderr.write(d)
        }
    });
    const done = (async () => {
        for await (const m of q) {
            if (process.env.SEAMS_DEBUG) console.error('[sdk]', m.type, 'subtype' in m ? m.subtype : '');
            if (m.type !== 'result') continue;
            turn = false;
            // A turn ended (interrupt): calls whose result never came back fail; queued ones start a new turn.
            for (const p of inFlight.values()) p.reject(new Error(`turn ended: ${m.subtype}`));
            inFlight.clear();
            if (queue.length && !closing) (turn = true), say('Run the tools you are asked to.');
        }
    })().catch(e => {
        for (const p of [...queue.splice(0), ...inFlight.values()]) p.reject(e as Error);
        inFlight.clear();
    });

    return {
        version,
        call: async (name: string, args: Record<string, unknown>, options?: { signal?: AbortSignal }) => {
            // A server that failed to start never reaches the model's tool list, so the model could not call it: report that.
            for (let i = 0; i < 30 && !modelTools.length; i++) {
                const lab = (await q.mcpServerStatus()).find(s => s.name === 'lab');
                if (lab?.status === 'connected') break;
                if (lab && lab.status !== 'pending') throw new Error(`MCP server ${lab.status}: ${lab.error ?? ''}`);
                await new Promise(r => setTimeout(r, 500));
            }
            return new Promise<unknown>((resolve, reject) => {
                const id = `toolu_${nextId++}`;
                queue.push({ id, name, args, resolve, reject });
                // The only cancel the SDK offers is interrupting the turn.
                options?.signal?.addEventListener('abort', () => void q.interrupt(), { once: true });
                if (!turn) (turn = true), say('Run the tools you are asked to.');
                // Let calls made in the same tick go out together, like a model's parallel tool calls.
                setImmediate(flush);
            });
        },
        // toolmeta: key is the name after "mcp__lab__" (what call() takes).
        toolsList: async () => {
            for (let i = 0; i < 60 && !modelTools.length; i++) await new Promise(r => setTimeout(r, 500));
            return modelTools.map(t => ({ key: (t.name ?? '').replace(/^mcp__lab__/, ''), def: t }));
        },
        close: async () => {
            closing = true;
            wake?.();
            flush();
            await Promise.race([done, new Promise(r => setTimeout(r, 10_000))]);
            q.close();
            http.close();
        }
    };
}
