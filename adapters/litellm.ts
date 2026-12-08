// LiteLLM proxy as an MCP gateway: the seams-lab stdio server sits behind it, and the MCP TS SDK client
// talks to the gateway over Streamable HTTP. A fresh proxy per run, so a crash in one scenario doesn't
// leak into the next. Needs .venv-litellm (uv venv --python 3.12 .venv-litellm && uv pip install "litellm[proxy]").
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

const KEY = 'sk-seams-lab';

const freePort = () =>
    new Promise<number>(resolve => {
        const srv = createServer();
        srv.listen(0, '127.0.0.1', () => {
            const port = (srv.address() as { port: number }).port;
            srv.close(() => resolve(port));
        });
    });

// elicitAnswer comes from the runner as an argument: importing bin/seams-lab.ts from here deadlocks when it is the entry
// module still in its top-level await (the import waits for that await, which waits for this adapter).
export async function litellmClient(root: string, serverCmd: string[], env: Record<string, string>, version: string, elicitAnswer?: (params: never) => Promise<unknown>) {
    const port = await freePort();
    const dir = mkdtempSync(path.join(tmpdir(), 'seams-litellm-'));
    const config = path.join(dir, 'config.yaml');
    const serverEnv = Object.entries(env)
        .map(([k, v]) => `      ${k}: ${JSON.stringify(v)}`)
        .join('\n');
    writeFileSync(
        config,
        `model_list: []\nmcp_servers:\n  lab:\n    transport: stdio\n    command: ${JSON.stringify(serverCmd[0])}\n    args: ${JSON.stringify(serverCmd.slice(1))}\n${serverEnv ? `    env:\n${serverEnv}\n` : ''}general_settings:\n  master_key: ${KEY}\n`
    );
    // SEAMS_LITELLM_BIN: run a litellm built from a local checkout instead of the pinned .venv-litellm release.
    const proxy = spawn(process.env.SEAMS_LITELLM_BIN ?? path.join(root, '.venv-litellm/bin/litellm'), ['--config', config, '--port', String(port)], {
        // timeoutcancel scenario: the gateway's own timeout toward the upstream server, in seconds.
        // A salt key is what lets the gateway continue a paginated listing (documented: no key, no continuation).
        env: { LITELLM_SALT_KEY: 'seams-lab-salt', ...process.env, LITELLM_ENABLE_MCP_STDIO: 'true', ...(env.SEAMS_TIMEOUT_MS && { LITELLM_MCP_CLIENT_TIMEOUT: String(Number(env.SEAMS_TIMEOUT_MS) / 1000) }) },
        stdio: 'ignore',
        detached: true
    });
    const base = `http://127.0.0.1:${port}`;
    for (let i = 0; i < 120; i++) {
        const ok = await fetch(`${base}/health/liveliness`).then(r => r.ok, () => false);
        if (ok) break;
        await new Promise(r => setTimeout(r, 500));
    }
    const { Client: McpClient, StreamableHTTPClientTransport } = await import('@modelcontextprotocol/client');
    // elicit2: the downstream client answers elicitation (elicitAnswer), so the gateway's relay is under test.
    const elicit = env.SEAMS_ELICIT === '1';
    const client = new McpClient({ name: 'seams-lab', version: '0.1.0' }, elicit ? { capabilities: { elicitation: { form: {} } }, ...(!env.SEAMS_LEGACY_ONLY && { versionNegotiation: { mode: 'auto' as const } }) } : undefined);
    if (elicit && elicitAnswer) client.setRequestHandler('elicitation/create', req => elicitAnswer(req.params as never) as never);
    // logging / completion: the downstream client's own handler and requests, so the gateway's relay is under test.
    const events: { kind: 'log'; level?: string; logger?: string; data?: unknown }[] = [];
    client.setNotificationHandler('notifications/message', n => void events.push({ kind: 'log', ...n.params }));
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp/`), { requestInit: { headers: { 'x-litellm-api-key': `Bearer ${KEY}` } } }));
    return {
        version,
        call: (name: string, args: Record<string, unknown>, options?: { signal?: AbortSignal }) =>
            // SEAMS_LITELLM_PROGRESS=1: ask for progress and reset the timeout on it, to see whether the gateway forwards progress.
            client.callTool({ name: `lab-${name}`, arguments: args }, {
                signal: options?.signal,
                ...(process.env.SEAMS_LITELLM_PROGRESS === '1' && { onprogress: (p: unknown) => console.error('[progress]', JSON.stringify(p)), resetTimeoutOnProgress: true })
            }),
        // The gateway's MCP endpoint, read with the TS SDK v2 client (follows nextCursor itself); names get the "lab-" prefix.
        events,
        extra: {
            'logging.events': async () => {},
            'logging.setLevel': (level?: string) => client.setLoggingLevel(level as never),
            // Prompt names carry the gateway's "lab-" prefix, as prompts/list shows them.
            complete: (arg?: string) => {
                const p = JSON.parse(arg!);
                return client.complete(p.ref.type === 'ref/prompt' ? { ...p, ref: { ...p.ref, name: `lab-${p.ref.name}` } } : p);
            },
            'tools.list': async () => (await client.listTools()).tools.map(t => ({ key: t.name.replace(/^lab-/, ''), def: t })),
            'prompts.list': () => client.listPrompts(),
            'prompts.get': (arg?: string) => (({ name, arguments: args }) => client.getPrompt({ name: `lab-${name}`, arguments: args }))(arg?.startsWith('{') ? JSON.parse(arg) : { name: arg, arguments: {} }),
            'resources.list': () => client.listResources(),
            'resources.templates': () => client.listResourceTemplates(),
            'resources.read': (uri?: string) => client.readResource({ uri: uri! })
        },
        close: async () => {
            await client.close().catch(() => {});
            try {
                process.kill(-proxy.pid!, 'SIGKILL');
            } catch {}
        }
    };
}
