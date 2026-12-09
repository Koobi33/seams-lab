// goose has no API to call one tool directly, so the adapter plays the model: a local OpenAI-compatible
// endpoint that answers each chat request with the tool calls the runner asked for, and reads the tool
// results from the next request. goose runs headless (`goose run`) against it.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

type Pending = { id: string; name: string; args: Record<string, unknown>; resolve: (v: unknown) => void; reject: (e: Error) => void };

// extension: goose CLI flags for the extension; defaults to the stdio server command.
export async function gooseClient(goose: string, serverCmd: string[], env: Record<string, string>, extension?: string[], headers?: Record<string, string>) {
    const queue: Pending[] = [];
    const inFlight = new Map<string, Pending>();
    let waiting: ServerResponse | null = null;
    let waitingStream = false;
    let toolNames: string[] = [];
    // toolmeta: the tool definitions goose sends the model.
    let modelTools: { function?: { name?: string } }[] = [];
    // goose prefixes tools with the extension name ("lab" for stdio, derived from the URL for HTTP).
    // dupname: a name exactly as goose lists it ("<ext>__search") is used as is.
    const wireName = (name: string) => (toolNames.includes(name) ? name : undefined) ?? toolNames.find(t => t.endsWith(`__${name}`)) ?? `lab__${name}`;
    let closing = false;
    let nextId = 1;

    const reply = (res: ServerResponse, stream: boolean, message: Record<string, unknown>) => {
        const finish = message.tool_calls ? 'tool_calls' : 'stop';
        if (!stream) {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ id: 'x', object: 'chat.completion', created: 0, model: 'fake', choices: [{ index: 0, message, finish_reason: finish }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
            return;
        }
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const delta = { role: 'assistant', content: message.content ?? null, ...(message.tool_calls ? { tool_calls: (message.tool_calls as object[]).map((t, index) => ({ index, ...t })) } : {}) };
        res.write(`data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 0, model: 'fake', choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 0, model: 'fake', choices: [{ index: 0, delta: {}, finish_reason: finish }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })}\n\n`);
        res.end('data: [DONE]\n\n');
    };

    // Answer the parked request with every queued call (several queued calls go out as parallel tool calls).
    const flush = () => {
        if (!waiting) return;
        const res = waiting;
        if (queue.length) {
            const calls = queue.splice(0);
            for (const c of calls) inFlight.set(c.id, c);
            waiting = null;
            reply(res, waitingStream, { role: 'assistant', content: null, tool_calls: calls.map(c => ({ id: c.id, type: 'function', function: { name: wireName(c.name), arguments: JSON.stringify(c.args) } })) });
        } else if (closing) {
            waiting = null;
            reply(res, waitingStream, { role: 'assistant', content: 'done' });
        }
    };

    const http = createServer(async (req: IncomingMessage, res: ServerResponse) => {
        if (process.env.SEAMS_DEBUG) console.error('[fake-model]', req.method, req.url);
        let body = '';
        for await (const chunk of req) body += chunk;
        if (!req.url?.includes('chat/completions')) {
            res.writeHead(200, { 'content-type': 'application/json' });
            return res.end(JSON.stringify({ data: [{ id: 'fake', object: 'model' }] }));
        }
        const json = JSON.parse(body || '{}') as { stream?: boolean; tools?: { function?: { name?: string } }[]; messages?: { role: string; tool_call_id?: string; content?: unknown }[] };
        // Side requests without tools (session title and the like) get a plain answer right away.
        if (json.tools?.length) (modelTools = json.tools), (toolNames = json.tools.map(t => t.function?.name ?? ''));
        if (!json.tools?.length) return reply(res, json.stream === true, { role: 'assistant', content: 'seams-lab' });
        for (const m of json.messages ?? []) {
            if (m.role !== 'tool' || !m.tool_call_id || !inFlight.has(m.tool_call_id)) continue;
            const p = inFlight.get(m.tool_call_id)!;
            inFlight.delete(m.tool_call_id);
            const text = typeof m.content === 'string' ? m.content : JSON.stringify(m.content);
            // OpenAI-format tool messages carry no error flag, so an isError result reaches this model as plain text.
            // goose reports a failed call (transport error, thrown tool) to the model with this prefix.
            p.resolve(text.startsWith('The tool call returned the following error') ? { status: 'error', text } : { text });
        }
        waiting = res;
        waitingStream = json.stream === true;
        flush();
    });
    await new Promise<void>(r => http.listen(0, '127.0.0.1', r));
    const port = (http.address() as { port: number }).port;

    const root = mkdtempSync(path.join(tmpdir(), 'seams-goose-'));
    // timeoutcancel scenario: --with-extension and --with-streamable-http-extension fix the timeout at 300 s, so the extension goes in the profile with its own timeout.
    // auth401: static headers (the extension's "headers" key) also need the profile; goose's default timeout is 300 s.
    const timeoutS = env.SEAMS_TIMEOUT_MS ? Math.max(1, Math.round(Number(env.SEAMS_TIMEOUT_MS) / 1000)) : headers ? 300 : 0;
    if (timeoutS) {
        mkdirSync(path.join(root, 'config'), { recursive: true });
        const url = extension?.[0] === '--with-streamable-http-extension' ? extension[1] : undefined;
        const ext = url
            ? { enabled: true, type: 'streamable_http', name: 'lab', uri: url, timeout: timeoutS, description: 'seams-lab', ...(headers && { headers }) }
            : { enabled: true, type: 'stdio', name: 'lab', cmd: serverCmd[0], args: serverCmd.slice(1), envs: env, timeout: timeoutS, description: 'seams-lab' };
        writeFileSync(path.join(root, 'config/config.yaml'), `extensions:\n  lab: ${JSON.stringify(ext)}\n`);
    }
    // SEAMS_GOOSE_BUILTIN adds bundled extensions (pagingresources: extensionmanager, which owns list_resources/read_resource).
    const builtin = process.env.SEAMS_GOOSE_BUILTIN ? ['--with-builtin', process.env.SEAMS_GOOSE_BUILTIN] : [];
    const extFlags = timeoutS ? [] : ['--no-profile', ...(extension ?? ['--with-extension', `lab:${serverCmd.join(' ')}`]), ...builtin];
    const proc = spawn(goose, ['run', '--no-session', '--max-turns', '10000', ...extFlags, '-t', 'Run the tools you are asked to.'], {
        env: {
            ...process.env,
            ...env,
            GOOSE_PATH_ROOT: root,
            GOOSE_PROVIDER: 'openai',
            GOOSE_MODEL: 'fake',
            OPENAI_HOST: `http://127.0.0.1:${port}`,
            OPENAI_API_KEY: 'fake',
            GOOSE_DISABLE_KEYRING: '1',
            GOOSE_TELEMETRY_ENABLED: 'false',
            GOOSE_MODE: 'auto'
        },
        stdio: ['ignore', 'ignore', process.env.SEAMS_DEBUG ? 'inherit' : 'ignore'],
        // roots scenario: goose answers roots/list with its working directory.
        ...(env.SEAMS_ROOTS_DIR && { cwd: env.SEAMS_ROOTS_DIR })
    });
    const exited = new Promise<number | null>(r => proc.on('exit', r));
    exited.then(code => {
        for (const p of [...queue.splice(0), ...inFlight.values()]) p.reject(new Error(`goose exited with code ${code}`));
        inFlight.clear();
    });

    const { execFileSync } = await import('node:child_process');
    const version = execFileSync(goose, ['--version']).toString().trim();

    return {
        version,
        call: (name: string, args: Record<string, unknown>) =>
            new Promise<unknown>((resolve, reject) => {
                queue.push({ id: `call_${nextId++}`, name, args, resolve, reject });
                // Let calls made in the same tick go out together, like a model's parallel tool calls.
                setImmediate(flush);
            }),
        // toolmeta: key is the name after goose's "<extension>__" prefix (what call() takes).
        toolsList: async () => {
            for (let i = 0; i < 60 && !modelTools.length; i++) await new Promise(r => setTimeout(r, 500));
            return modelTools.map(t => ({ key: (t.function?.name ?? '').split('__').slice(1).join('__'), def: t }));
        },
        close: async () => {
            closing = true;
            flush();
            await Promise.race([exited, new Promise(r => setTimeout(r, 10_000))]);
            proc.kill('SIGKILL');
            http.close();
        }
    };
}
