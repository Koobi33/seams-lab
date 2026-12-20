#!/usr/bin/env -S npx tsx
// Run one failure scenario against one MCP client and print the result as JSON.
// Usage: seams-lab run --client <name> --scenario <name> [--cap-ms N]
//        seams-lab matrix [--clients a,b] [--scenarios x,y] [--out results.jsonl] [--prev previous.jsonl]
import { appendFileSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, existsSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export type CallOptions = { signal?: AbortSignal };
export type Client = {
    version: string;
    call(name: string, args: Record<string, unknown>, options?: CallOptions): Promise<unknown>;
    close(): Promise<void>;
    // Scenarios this client has no way to drive (e.g. goose has no per-call cancel).
    unsupported?: string[];
    // pagingprompts/pagingresources: the client's own public prompts/resources API, where it has one.
    extra?: Partial<Record<Extra, (arg?: string) => Promise<unknown>>>;
    // subscribe scenario: what the client's own callbacks saw (resources/updated, resources/list_changed).
    events?: SubEvent[];
};
// roots.set (roots scenario): arg is JSON [{dir, uri, name}], the client's whole new root list.
// logging.events (logging scenario): a marker, the adapter forwards server log messages to `events` as kind "log";
// logging.setLevel: arg is the level, through the client's own API; logging.config: a marker, the adapter passes
// SEAMS_LOG_LEVEL to the client's own log level option at construction. complete (completion scenario): arg is JSON
// {ref, argument, context?} as in completion/complete; the adapter maps it onto its own API.
// prompts.get: arg is the name, or JSON {name, arguments} (promptget scenario). tools.list (toolmeta scenario): the tools as
// the client holds them for the model, [{key, def}] (key: what call() takes) or the raw MCP tool list.
// toolmeta: a JSON copy without functions or cycles.
const plain = (v: unknown) => {
    const seen = new WeakSet();
    try {
        return JSON.parse(JSON.stringify(v ?? null, (_k, x) => (typeof x === 'function' ? undefined : typeof x === 'object' && x ? (seen.has(x) ? undefined : (seen.add(x), x)) : x)));
    } catch (e) {
        return String(e);
    }
};
const pgArg = (arg?: string): { name: string; arguments: Record<string, string> } => (arg?.startsWith('{') ? JSON.parse(arg) : { name: arg!, arguments: {} });
export type Extra = 'tools.list' | 'prompts.list' | 'prompts.get' | 'resources.list' | 'resources.templates' | 'resources.read' | 'resources.subscribe' | 'resources.unsubscribe' | 'roots.set' | 'logging.events' | 'logging.setLevel' | 'logging.config' | 'complete';
export type SubEvent = { kind: 'updated' | 'list_changed' | 'log'; uri?: string; level?: string; logger?: string; data?: unknown };
export type Result = {
    client: string;
    clientVersion: string;
    scenario: string;
    transport: 'stdio' | 'http';
    outcome: string;
    durationMs: number;
    detail: unknown;
};

const ROOT = path.resolve(import.meta.dirname, '..');
// SEAMS_SERVER_CMD='["node","server/paged_server.mjs"]' swaps in another stdio server (paging scenario).
const SERVER: { command: string; args: string[] } = process.env.SEAMS_SERVER_CMD
    ? (([command, ...args]: string[]) => ({ command, args: args.map(a => (a.startsWith('server/') ? path.join(ROOT, a) : a)) }))(JSON.parse(process.env.SEAMS_SERVER_CMD))
    : { command: 'npx', args: ['tsx', path.join(ROOT, 'server/server.ts')] };
const require = createRequire(import.meta.url);
// Some packages don't export package.json, so walk up from the resolved entry point.
const versionOf = (pkg: string) => {
    try {
        let dir = path.dirname(require.resolve(pkg));
        while (dir !== path.dirname(dir)) {
            const file = path.join(dir, 'package.json');
            if (existsSync(file)) {
                const json = JSON.parse(readFileSync(file, 'utf8')) as { name?: string; version?: string };
                if (json.name === pkg) return json.version ?? 'unknown';
            }
            dir = path.dirname(dir);
        }
    } catch {}
    return 'unknown';
};

// Clients in other languages run as a driver process that speaks JSON lines (see adapters/py_driver.py).
async function driverClient(command: string, args: string[], env: Record<string, string>): Promise<Client> {
    const { spawn } = await import('node:child_process');
    // srvcancel: SEAMS_DRIVER_STDERR keeps the driver's stderr (errors logged after a server cancel).
    const stderr = env.SEAMS_DRIVER_STDERR ? openSync(env.SEAMS_DRIVER_STDERR, 'a') : 'ignore';
    const proc = spawn(command, args, { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', stderr] });
    // Split on \n only: readline also breaks on \r, U+2028 and U+2029, which serde_json writes raw inside strings.
    const lines = new (await import('node:events')).EventEmitter();
    let buf = '';
    proc.stdout!.setEncoding('utf8').on('data', (d: string) => {
        const parts = (buf + d).split('\n');
        buf = parts.pop()!;
        for (const l of parts) lines.emit('line', l);
    });
    const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
    let ready: (v: { version: string; extras: Extra[] }) => void;
    const events: SubEvent[] = [];
    let failStart: (e: Error) => void;
    const started = new Promise<{ version: string; extras: Extra[] }>((res, rej) => ((ready = res), (failStart = rej)));
    lines.on('line', line => {
        let msg: { ready?: boolean; version?: string; extras?: Extra[]; id?: number; ok?: unknown; error?: string; kind?: string; event?: SubEvent };
        try {
            msg = JSON.parse(line);
        } catch {
            return; // a library printed to stdout
        }
        if (msg.ready) return ready({ version: msg.version ?? 'unknown', extras: msg.extras ?? [] });
        if (msg.event) return void events.push(msg.event); // {"event": {"kind": "updated", "uri": "..."}} from the client's callback
        const p = pending.get(msg.id!);
        if (!p) return;
        pending.delete(msg.id!);
        if ('ok' in msg) p.resolve(msg.ok);
        else p.reject(new Error(`${msg.kind ? `${msg.kind}: ` : ''}${msg.error}`));
    });
    proc.on('exit', code => {
        failStart(new Error(`driver exited with code ${code}`));
        for (const p of pending.values()) p.reject(new Error(`driver exited with code ${code}`));
        pending.clear();
    });
    const { version, extras } = await started;
    let nextId = 1;
    const send = (msg: object) => proc.stdin!.write(JSON.stringify(msg) + '\n');
    const request = (msg: object) =>
        new Promise((resolve, reject) => {
            const id = nextId++;
            pending.set(id, { resolve, reject });
            send({ ...msg, id });
        });
    return {
        version,
        ...((extras.includes('resources.subscribe') || extras.includes('logging.events')) && { events }),
        // Driver ops for the client's prompts/resources API: {"op": "extra", "method": "prompts.get", "arg": "..."}.
        extra: Object.fromEntries(extras.map(method => [method, (arg?: string) => request({ op: 'extra', method, arg })])),
        call: (name, callArgs, options) =>
            new Promise((resolve, reject) => {
                const id = nextId++;
                pending.set(id, { resolve, reject });
                options?.signal?.addEventListener('abort', () => send({ op: 'cancel', id }), { once: true });
                send({ op: 'call', id, name, args: callArgs });
            }),
        close: async () => {
            send({ op: 'close' });
            await new Promise(res => {
                const t = setTimeout(() => (proc.kill('SIGKILL'), res(null)), 15_000);
                proc.once('exit', () => (clearTimeout(t), res(null)));
            });
        }
    };
}

// SEAMS_PY points the Python driver at another environment (e.g. a client built from source).
const PY = process.env.SEAMS_PY ?? (existsSync(path.join(ROOT, '.venv-py/bin/python')) ? path.join(ROOT, '.venv-py/bin/python') : 'python3');
// CrewAI needs Python 3.12 (tiktoken has no 3.14 wheel), so it gets its own venv when present.
// Some clients need their own venv: CrewAI needs Python 3.12 (tiktoken has no 3.14 wheel), and
// smolagents 1.26 (mcpadapt) breaks with mcp 2.x until the fix on main ships.
const OWN_VENV: Record<string, string> = { crewai: '.venv-crew', smolagents: '.venv-smol', 'semantic-kernel': '.venv-sk', openhands: '.venv-oh', strands: '.venv-strands', camel: '.venv-camel', 'langchain-py': '.venv-lcpy', 'mcp-use': '.venv-mcpuse', agentscope: '.venv-agentscope', 'agent-framework': '.venv-maf', dspy: '.venv-dspy', praisonai: '.venv-praison' };
const pyFor = (name: string) => {
    const own = OWN_VENV[name] && path.join(ROOT, OWN_VENV[name], 'bin/python');
    return process.env.SEAMS_PY ?? (own && existsSync(own) ? own : PY);
};
const pyDriver = (name: string) => (env: Record<string, string>, target?: Target) =>
    driverClient(pyFor(name), [path.join(ROOT, 'adapters/py_driver.py'), name, JSON.stringify(target?.url ? target : [SERVER.command, ...SERVER.args])], env);

// A factory gets the env for the stdio server and, for HTTP scenarios, the server URL instead.
// auth401: headers are static HTTP headers the adapter passes the way its framework takes them.
export type Target = { url?: string; headers?: Record<string, string> };
// SEAMS_PROTOCOL_VERSION (conformance bridge): the revision the runner asked for, mapped onto each client's own option.
// A 2026-07-28-or-later revision pins it; an older one selects the legacy initialize handshake. Unset keeps the default.
const pinVersion = (v = process.env.SEAMS_PROTOCOL_VERSION) => (v ? (v >= '2026-07-28' || v === 'draft' ? ({ pin: v === 'draft' ? '2026-07-28' : v } as const) : ('legacy' as const)) : undefined);
export const CLIENTS: Record<string, (env: Record<string, string>, target?: Target) => Promise<Client>> = {
    // Build once: cargo build --release --manifest-path adapters/rmcp-driver/Cargo.toml
    // goose plays against a fake OpenAI-compatible model (adapters/goose.ts). SEAMS_GOOSE overrides the binary.
    goose: async (env, target) => {
        const { gooseClient } = await import('../adapters/goose.ts');
        const sibling = path.resolve(ROOT, '../aaif-goose__goose/target/release/goose');
        const bin = process.env.SEAMS_GOOSE ?? (existsSync(sibling) ? sibling : 'goose');
        const ext = target?.url ? ['--with-streamable-http-extension', target.url] : undefined;
        const c = await gooseClient(bin, [SERVER.command, ...SERVER.args], env, ext, target?.headers);
        // The agent's own resource tools (extensionmanager list_resources/read_resource). Prompts are CLI slash commands only.
        // goose names a --with-streamable-http-extension after its URL (127.0.0.1:3333/mcp -> 127_0_0_1_3333_mcp).
        const name = target?.url ? (({ host, pathname }) => `${host}${pathname}`.replace(/[^A-Za-z0-9]+/g, '_'))(new URL(target.url)) : 'lab';
        const extra = { 'tools.list': c.toolsList, 'resources.list': () => c.call('list_resources', { extension_name: name }), 'resources.read': (uri?: string) => c.call('read_resource', { uri, extension_name: name }) };
        return { ...c, extra, unsupported: ['cancel'] };
    },
    // Claude Agent SDK plays against a fake Anthropic Messages endpoint (adapters/claude-agent-sdk.ts). Cancel is query.interrupt().
    'claude-agent-sdk': async (env, target) => {
        const { claudeAgentClient } = await import('../adapters/claude-agent-sdk.ts');
        const server = target?.url ? { type: 'http', url: target.url, headers: target.headers } : { type: 'stdio', ...SERVER, env: { ...process.env, ...env } };
        return claudeAgentClient(server, env, versionOf('@anthropic-ai/claude-agent-sdk'), env.SEAMS_ELICIT ? elicitAnswer : undefined);
    },
    // LiteLLM proxy as an MCP gateway in front of the stdio server (adapters/litellm.ts). Stdio scenarios only.
    litellm: async (env, target) => {
        if (target?.url) return { version: 'n/a', call: async () => null, close: async () => {}, unsupported: ['session'] };
        const { litellmClient } = await import('../adapters/litellm.ts');
        const { execFileSync } = await import('node:child_process');
        const version = execFileSync(path.join(ROOT, '.venv-litellm/bin/python'), ['-c', 'import importlib.metadata as m; print(m.version("litellm"))']).toString().trim();
        return litellmClient(ROOT, [SERVER.command, ...SERVER.args], env, version, elicitAnswer as never);
    },
    rmcp: (env, target) => driverClient(process.env.SEAMS_RMCP_DRIVER ?? path.join(ROOT, 'adapters/rmcp-driver/target/release/rmcp-driver'), [JSON.stringify(target?.url ? target : [SERVER.command, ...SERVER.args])], env),
    // Official Go SDK client. Build once: cd adapters/go-driver && go build -o go-driver .
    // SEAMS_GO_DRIVER: a driver built against another go-sdk checkout (go mod edit -replace).
    'go-sdk': (env, target) => driverClient(process.env.SEAMS_GO_DRIVER ?? path.join(ROOT, 'adapters/go-driver/go-driver'), [JSON.stringify(target?.url ? target : [SERVER.command, ...SERVER.args])], env),
    'pydantic-ai': pyDriver('pydantic-ai'),
    'openai-agents': pyDriver('openai-agents'),
    crewai: pyDriver('crewai'),
    llamaindex: pyDriver('llamaindex'),
    agno: pyDriver('agno'),
    dspy: pyDriver('dspy'),
    praisonai: pyDriver('praisonai'),
    haystack: pyDriver('haystack'),
    strands: pyDriver('strands'),
    camel: pyDriver('camel'),
    // langchain.mcp (langchain 1.x, Python; successor of langchain-mcp-adapters).
    'langchain-py': pyDriver('langchain-py'),
    // mcp-use: the agent path calls tools without a timeout.
    'mcp-use': async (env, target) => ({ ...(await pyDriver('mcp-use')(env, target)), unsupported: ['timeout'] }),
    // AgentScope 2.x MCPClient (stateful; stdio must be stateful).
    agentscope: pyDriver('agentscope'),
    // mcp-use TypeScript v2 (@mcp-use/client, on TS SDK v2). Tools come from the catalog cached at initialize, as
    // MCPAgent's NativeAdapter sees them; the call goes through connector.callTool with the client's public options
    // (MCPAgent itself passes none: no signal, no timeout).
    'mcp-use-ts': async (env, target) => {
        process.env.MCP_USE_ANONYMIZED_TELEMETRY = 'false';
        const { MCPClient } = await import('@mcp-use/client');
        // roots: the server entry's "roots" list; session.setRoots changes it and notifies. sampling: onSampling.
        const lab = { ...(target?.url ? { url: target.url, headers: target.headers } : { ...SERVER, env: { ...process.env, ...env } as Record<string, string>, stderr: 'ignore' }), ...(env.SEAMS_ELICIT && { onElicitation: elicitAnswer }), ...(env.SEAMS_SAMPLING && { onSampling: sampleAnswer }), ...(env.SEAMS_ROOTS_DIR && { roots: rootsOf([env.SEAMS_ROOTS_DIR]).map(({ uri, name }) => ({ uri, name })) }) };
        const client = MCPClient.fromDict({ mcpServers: { lab: { ...lab, ...(pinVersion() && { protocolNegotiation: pinVersion() }) } } });
        const session = await client.createSession('lab');
        const known = new Set(session.connector.tools.map(t => t.name));
        // subscribe: subscribeToResource/unsubscribeFromResource, updates through onNotification.
        const events: SubEvent[] = [];
        session.connector.onNotification((n: { method: string; params?: { uri?: string } }) => {
            if (n.method === 'notifications/resources/updated') events.push({ kind: 'updated', uri: n.params?.uri });
            if (n.method === 'notifications/resources/list_changed') events.push({ kind: 'list_changed' });
        });
        return {
            // ESM-only exports: require.resolve can't find it, so read package.json directly.
            version: JSON.parse(readFileSync(path.join(ROOT, 'node_modules/@mcp-use/client/package.json'), 'utf8')).version,
            call: async (name, args, options) => {
                if (!known.has(name)) throw new Error(`Unknown tool: ${name}`); // what NativeAdapter's dispatcher throws
                return session.connector.callTool(name, args, { signal: options?.signal, ...(env.SEAMS_TIMEOUT_MS && { timeout: Number(env.SEAMS_TIMEOUT_MS) }), ...(env.SEAMS_PROGRESS_RESET && { resetTimeoutOnProgress: true }) });
            },
            extra: {
                'tools.list': async () => session.connector.tools,
                'prompts.list': () => session.connector.listPrompts(),
                'prompts.get': arg => (({ name, arguments: a }) => session.connector.getPrompt(name, a))(pgArg(arg)),
                'resources.list': () => session.connector.listAllResources(),
                'resources.templates': () => session.connector.listResourceTemplates(),
                'resources.read': uri => session.connector.readResource(uri!),
                'resources.subscribe': uri => session.subscribeToResource(uri!),
                'resources.unsubscribe': uri => session.unsubscribeFromResource(uri!),
                complete: arg => session.complete(JSON.parse(arg!)),
                'roots.set': arg => session.setRoots((JSON.parse(arg!) as { uri: string; name: string }[]).map(({ uri, name }) => ({ uri, name })))
            },
            events,
            close: () => client.closeAllSessions()
        };
    },
    // OpenAI Agents SDK for JS (@openai/agents, MCP over @modelcontextprotocol/client v2). The JS twin of 'openai-agents':
    // tools as Agent.getAllTools converts them, each call through invokeFunctionTool, the Runner's per-call step (default
    // MCP errorFunction: a failure becomes 'An error occurred while running the tool.' for the model); cancel is the
    // Runner's signal in the call details. No prompts, elicitation, sampling or roots API; resources are list/read only.
    'openai-agents-js': async (env, target) => {
        const { Agent, MCPServerStdio, MCPServerStreamableHttp, RunContext, invokeFunctionTool } = await import('@openai/agents');
        const timeout = env.SEAMS_TIMEOUT_MS ? { timeout: Number(env.SEAMS_TIMEOUT_MS) } : {};
        const server = target?.url
            ? new MCPServerStreamableHttp({ name: 'lab', url: target.url, ...(target.headers && { requestInit: { headers: target.headers } }), ...timeout })
            : new MCPServerStdio({ name: 'lab', ...SERVER, env: { ...process.env, ...env } as Record<string, string>, ...timeout });
        await server.connect();
        const runContext = new RunContext();
        const tools = Object.fromEntries((await new Agent({ name: 'lab', mcpServers: [server] }).getAllTools(runContext)).map(t => [t.name, t as any]));
        let n = 0;
        return {
            version: versionOf('@openai/agents'),
            call: async (name, args, options) => {
                if (!tools[name]) throw new Error(`Tool ${name} not found`);
                const input = JSON.stringify(args);
                const callId = `c${++n}`;
                const out = await invokeFunctionTool({ tool: tools[name], runContext, input, details: { toolCall: { type: 'function_call', callId, name, arguments: input }, signal: options?.signal } as never });
                return typeof out === 'string' && out.startsWith('An error occurred while running the tool') ? { status: 'error', text: out } : out;
            },
            extra: {
                'tools.list': async () => Object.entries(tools).map(([key, t]) => ({ key, def: { name: t.name, description: t.description, parameters: t.parameters, strict: t.strict } })),
                'resources.list': () => server.listResources(),
                'resources.templates': () => server.listResourceTemplates(),
                'resources.read': uri => server.readResource(uri!)
            },
            close: () => server.close()
        };
    },
    // Microsoft Agent Framework (Python): MCPStdioTool / MCPStreamableHTTPTool, calls through the agent's function-invocation step.
    'agent-framework': pyDriver('agent-framework'),
    // OpenHands SDK calls tools synchronously; a call can't be cancelled from outside.
    openhands: async (env, target) => ({ ...(await pyDriver('openhands')(env, target)), unsupported: ['cancel'] }),
    'semantic-kernel': pyDriver('semantic-kernel'),
    // smolagents' MCPClient is synchronous; a call can't be cancelled from outside.
    smolagents: async (env, target) => ({ ...(await pyDriver('smolagents')(env, target)), unsupported: ['cancel'] }),
    // Google ADK: the driver plays the model for an LlmAgent with an McpToolset; no per-call cancel.
    adk: async (env, target) => ({ ...(await pyDriver('adk')(env, target)), unsupported: ['cancel'] }),
    'ai-sdk': async (env, target) => {
        const { createMCPClient } = await import('@ai-sdk/mcp');
        const stdio = await import('@ai-sdk/mcp/mcp-stdio');
        // 1.x only exports the Experimental_ name.
        const StdioMCPTransport = (stdio as Record<string, unknown>).StdioMCPTransport as typeof stdio.Experimental_StdioMCPTransport ?? stdio.Experimental_StdioMCPTransport;
        const mcp = await createMCPClient({ ...(env.SEAMS_ELICIT && { capabilities: { elicitation: {} } }), transport: target?.url ? { type: 'http', url: target.url, headers: target.headers } : new StdioMCPTransport({ ...SERVER, env: { ...process.env, ...env } as Record<string, string>, stderr: 'ignore' }) });
        // elicit2: the documented pair, capabilities.elicitation plus onElicitationRequest.
        if (env.SEAMS_ELICIT) {
            const { ElicitationRequestSchema } = await import('@ai-sdk/mcp');
            mcp.onElicitationRequest(ElicitationRequestSchema, req => elicitAnswer(req.params as never) as never);
        }
        const tools = await mcp.tools();
        const version = versionOf('@ai-sdk/mcp');
        return {
            version,
            // 1.x callTool takes no timeout (options: { abortSignal } only).
            ...(version.startsWith('1.') && { unsupported: ['timeout'] }),
            // The tool's execute() takes no timeout; the client's own callTool does (timeoutcancel scenario).
            call: (name, args, options) =>
                env.SEAMS_TIMEOUT_MS
                    ? mcp.callTool({ name, arguments: args, options: { timeout: Number(env.SEAMS_TIMEOUT_MS), signal: options?.signal } })
                    : tools[name].execute!(args, { toolCallId: name, messages: [], abortSignal: options?.signal } as never),
            extra: {
                'tools.list': async () => Promise.all(Object.entries(tools).map(async ([key, t]: [string, any]) => ({ key, def: { ...plain(t), inputSchema: await t.inputSchema?.jsonSchema, outputSchema: await t.outputSchema?.jsonSchema } }))),
                'prompts.list': () => mcp.experimental_listPrompts(),
                'prompts.get': arg => mcp.experimental_getPrompt(pgArg(arg)),
                'resources.list': () => mcp.listResources(),
                'resources.templates': () => mcp.listResourceTemplates(),
                'resources.read': uri => mcp.readResource({ uri: uri! })
            },
            close: () => mcp.close()
        };
    },
    langchain: async (env, target) => {
        const { MultiServerMCPClient } = await import('@langchain/mcp-adapters');
        const lab = target?.url ? { transport: 'http' as const, url: target.url, headers: target.headers } : { transport: 'stdio' as const, ...SERVER, env: { ...process.env, ...env } as Record<string, string>, stderr: 'ignore' as const };
        // maxtimeout: onProgress is the only progress option; it adds a progressToken.
        // subscribe: resourceSubscriptions is connection config (subscribed at connect, no unsubscribe API).
        const events: SubEvent[] = [];
        const subscribe = env.SEAMS_SUBSCRIBE && {
            resourceSubscriptions: ['lab://counter'],
            onResourcesUpdated: (r: { uri: string }) => void events.push({ kind: 'updated', uri: r.uri }),
            onResourcesListChanged: () => void events.push({ kind: 'list_changed' })
        };
        // logging: onMessage (per connection); setLoggingLevel is legacy-only, logLevel config is the 2026-07-28 opt-in.
        const logging = env.SEAMS_LOGGING && { onMessage: (m: { level: string; logger?: string; data?: unknown }) => void events.push({ kind: 'log', ...m }), ...(env.SEAMS_LOG_LEVEL && { logLevel: env.SEAMS_LOG_LEVEL }) };
        const client = new MultiServerMCPClient({ mcpServers: { lab: { ...lab, ...(env.SEAMS_PROGRESS_RESET && { onProgress: () => {} }), ...subscribe, ...logging, ...(pinVersion() && { mode: pinVersion() === 'legacy' ? 'legacy' : 'modern' }), ...(process.env.SEAMS_ELICIT_LC === 'legacy' && { mode: 'legacy', onElicitation: (req: never) => elicitAnswer(req) as never }) } }, ...(env.SEAMS_TIMEOUT_MS && { defaultToolTimeout: Number(env.SEAMS_TIMEOUT_MS) }) });
        const tools = Object.fromEntries((await client.getTools()).map(t => [t.name.replace(/^lab__?/, ''), t]));
        // elicit2 on the default (auto/modern) config: elicitation is a LangGraph interrupt, answered by resuming the
        // graph with createMCPElicitationResume. SEAMS_ELICIT_LC=legacy uses mode "legacy" + onElicitation instead.
        const graphCall = env.SEAMS_ELICIT && process.env.SEAMS_ELICIT_LC !== 'legacy' && (await (async () => {
            const { StateGraph, MessagesAnnotation, MemorySaver, Command, START, END } = await import('@langchain/langgraph');
            const { ToolNode } = await import('@langchain/langgraph/prebuilt');
            const { AIMessage } = await import('@langchain/core/messages');
            const { createMCPElicitationResume } = await import('@langchain/mcp-adapters');
            const graph = new StateGraph(MessagesAnnotation).addNode('tools', new ToolNode(Object.values(tools))).addEdge(START, 'tools').addEdge('tools', END).compile({ checkpointer: new MemorySaver() });
            let n = 0;
            return async (name: string, args: Record<string, unknown>, signal?: AbortSignal) => {
                const config = { configurable: { thread_id: `t${++n}` }, signal };
                let out: any = await graph.invoke({ messages: [new AIMessage({ content: '', tool_calls: [{ id: `tc-${n}`, name: tools[name].name, args }] })] }, config);
                for (let round = 0; out.__interrupt__?.length && round < 10; round++) {
                    const resume = {};
                    for (const intr of out.__interrupt__) {
                        const answers: Record<string, unknown> = {};
                        for (const [key, req] of Object.entries((intr.value as { requests: Record<string, never> }).requests)) answers[key] = await elicitAnswer(req);
                        Object.assign(resume, createMCPElicitationResume(intr, answers as never));
                    }
                    out = await graph.invoke(new Command({ resume }), config);
                }
                if (out.__interrupt__?.length) return { status: 'error', text: `still interrupted: ${JSON.stringify(out.__interrupt__).slice(0, 300)}` };
                return out.messages.at(-1);
            };
        })());
        return {
            version: versionOf('@langchain/mcp-adapters'),
            call: (name, args, options) =>
                graphCall ? graphCall(name, args, options?.signal) : tools[name].invoke({ type: 'tool_call', id: `tc-${name}`, name: tools[name].name, args }, { signal: options?.signal } as never),
            // No prompts API in @langchain/mcp-adapters.
            ...((subscribe || logging) && { events }),
            extra: {
                // What a chat model's bindTools sends for each tool.
                'tools.list': async () => {
                    const { convertToOpenAITool } = await import('@langchain/core/utils/function_calling');
                    return Object.entries(tools).map(([key, t]) => ({ key, def: convertToOpenAITool(t as never) }));
                },
                ...(logging && { 'logging.events': async () => {}, 'logging.config': async () => {}, 'logging.setLevel': (level?: string) => client.setLoggingLevel('lab', level as never) }),
                'resources.list': () => client.listResources('lab'),
                'resources.templates': () => client.listResourceTemplates('lab'),
                'resources.read': uri => client.readResource('lab', uri!),
                ...(subscribe && { 'resources.subscribe': async () => {} })
            },
            close: () => client.close()
        };
    },
    mastra: async (env, target) => {
        const { MCPClient } = await import('@mastra/mcp');
        // logging: the server entry's logger (server messages carry "[MCP SERVER LOG]"); serverLogLevel is the
        // per-request opt-in level (default info). Mastra has no setLevel and no completion API.
        const mastraEvents: SubEvent[] = [];
        const mcp = new MCPClient({ id: `seams-${process.pid}-${Date.now()}`, servers: { lab: { ...(pinVersion() && { protocolVersion: pinVersion() === 'legacy' ? 'legacy' : process.env.SEAMS_PROTOCOL_VERSION === 'draft' ? '2026-07-28' : process.env.SEAMS_PROTOCOL_VERSION }), ...(target?.url ? { url: new URL(target.url), requestInit: { headers: target.headers } } : { ...SERVER, env: { ...process.env, ...env } as Record<string, string> }), ...(env.SEAMS_PROGRESS_RESET && { enableProgressTracking: true }), ...(env.SEAMS_ELICIT && { inputRequests: ({ params }: { params: never }) => elicitAnswer(params) }), ...(env.SEAMS_LOGGING && { logger: (m: { message: string; level: string; details?: { logger?: string; data?: unknown } }) => /\[MCP SERVER LOG\]/.test(m.message) && void mastraEvents.push({ kind: 'log', level: m.level, logger: m.details?.logger, data: m.details?.data }) }), ...(env.SEAMS_LOG_LEVEL && { serverLogLevel: env.SEAMS_LOG_LEVEL }) } as any }, ...(env.SEAMS_TIMEOUT_MS && { timeout: Number(env.SEAMS_TIMEOUT_MS) }) });
        const tools = Object.fromEntries(Object.entries(await mcp.listTools()).map(([k, t]) => [k.replace(/^lab_/, ''), t])) as Record<string, any>;
        return {
            version: versionOf('@mastra/mcp'),
            call: (name, args, options) => tools[name].execute(args, { abortSignal: options?.signal }),
            events: mastraEvents,
            extra: {
                ...(env.SEAMS_LOGGING && { 'logging.events': async () => {}, 'logging.config': async () => {} }),
                'resources.subscribe': async uri => {
                    await mcp.resources.onUpdated('lab', (p: { uri: string }) => void mastraEvents.push({ kind: 'updated', uri: p.uri }));
                    await mcp.resources.onListChanged('lab', () => void mastraEvents.push({ kind: 'list_changed' }));
                    return mcp.resources.subscribe('lab', uri!);
                },
                'resources.unsubscribe': uri => mcp.resources.unsubscribe('lab', uri!),
                // Mastra wraps the MCP inputSchema as a Standard JSON Schema; input() is what reaches the model.
                'tools.list': async () => Object.entries(tools).map(([key, t]) => ({ key, def: { ...plain(t), inputSchema: t.inputSchema?.['~standard']?.jsonSchema?.input?.({ target: 'draft-2020-12' }) } })),
                'prompts.list': () => mcp.prompts.list(),
                'prompts.get': arg => (({ name, arguments: args }) => mcp.prompts.get({ serverName: 'lab', name, args }))(pgArg(arg)),
                'resources.list': () => mcp.resources.list(),
                'resources.templates': () => mcp.resources.templates(),
                'resources.read': uri => mcp.resources.read('lab', uri!)
            },
            close: () => mcp.disconnect()
        };
    },
    genkit: async (env, target) => {
        const { genkit } = await import('genkit');
        const { createMcpClient } = await import('@genkit-ai/mcp');
        // Genkit 1.x validates with ajv (draft-07 only); the first call of a tool whose inputSchema declares
        // JSON Schema 2020-12 fails. Known, fixed in the ajv removal (genkit#7084). Use their documented switch.
        const { setGenkitRuntimeConfig } = await import('@genkit-ai/core');
        setGenkitRuntimeConfig({ jsonSchemaMode: 'interpret' });
        const ai = genkit({});
        // roots: mcpServer.roots; updateRoots changes them and sends roots/list_changed.
        const server = { ...(target?.url ? { url: target.url, requestInit: { headers: target.headers } } : { ...SERVER, env: { ...process.env, ...env } as Record<string, string> }), ...(env.SEAMS_ROOTS_DIR && { roots: rootsOf([env.SEAMS_ROOTS_DIR]).map(({ uri, name }) => ({ uri, name })) }) };
        const mcp = createMcpClient({ name: 'lab', mcpServer: server });
        await mcp.ready();
        // What generate() runs for a tool request: the tool action named "lab/<tool>".
        const tools = Object.fromEntries((await mcp.getActiveTools(ai)).map(t => [t.__action.name.split('/').pop()!, t])) as Record<string, any>;
        return {
            version: versionOf('@genkit-ai/mcp'),
            call: (name, args, options) => tools[name](args, { abortSignal: options?.signal }),
            // Prompts and resources as Genkit registers them for generate(): looked up by name in the client's own lists.
            extra: {
                // The tool action generate() offers the model.
                'tools.list': async () => Object.entries(tools).map(([key, t]) => ({ key, def: { name: t.__action.name, description: t.__action.description, inputSchema: t.__action.inputJsonSchema, outputSchema: t.__action.outputJsonSchema, metadata: plain(t.__action.metadata) } })),
                'prompts.list': async () => (await mcp.getActivePrompts(ai)).map(p => p.ref.name),
                'prompts.get': async arg => {
                    const { name, arguments: args } = pgArg(arg);
                    const p = await mcp.getPrompt(ai, name);
                    if (!p) throw new Error(`getPrompt returned undefined for ${name}`);
                    return p.render(args);
                },
                'roots.set': arg => mcp.updateRoots((JSON.parse(arg!) as { uri: string; name: string }[]).map(({ uri, name }) => ({ uri, name }))),
                'resources.list': async () => (await mcp.getActiveResources(ai)).map((r: any) => r.__action.name),
                'resources.read': async uri => {
                    const all = (await mcp.getActiveResources(ai)) as any[];
                    // resblob: a templated URI resolves the way generate() resolves a resource part, via the action's matcher.
                    const r = all.find((a: any) => a.__action.metadata?.resource?.uri === uri || a.__action.name === `lab/${uri!.replace('lab://', '')}`) ?? all.find((a: any) => a.matches?.({ uri }));
                    if (!r) throw new Error(`resource not listed: ${uri}`);
                    return r({ uri });
                }
            },
            close: () => mcp.disable(),
            // @genkit-ai/mcp has no request timeout option; calls use the SDK's 60 s default.
            unsupported: ['timeout']
        };
    },
    cline: async (env, target) => {
        // SEAMS_CLINE_CORE points at a build from source (sdk/packages/core/dist/index.js).
        const { InMemoryMcpManager, createDefaultMcpServerClientFactory } = await import(process.env.SEAMS_CLINE_CORE ?? '@cline/core');
        const manager = new InMemoryMcpManager({ clientFactory: createDefaultMcpServerClientFactory() });
        const transport = target?.url
            ? { type: 'streamableHttp' as const, url: target.url, headers: target.headers }
            : { type: 'stdio' as const, command: SERVER.command, args: SERVER.args, env: { ...process.env, ...env } as Record<string, string> };
        await manager.registerServer({ name: 'lab', transport, ...(env.SEAMS_TIMEOUT_MS && { timeoutSeconds: Number(env.SEAMS_TIMEOUT_MS) / 1000 }) });
        await manager.listTools('lab');
        return {
            version: versionOf('@cline/core'),
            // What a Cline MCP tool's execute() runs (createMcpTools in @cline/core).
            call: (name, args, options) => manager.callTool({ serverName: 'lab', toolName: name, arguments: args, context: { agentId: 'seams', iteration: 0, signal: options?.signal } }) as any,
            // @cline/core has readResource by URI and no prompts or list API.
            extra: { 'tools.list': () => manager.listTools('lab'), 'resources.read': uri => manager.readResource({ serverName: 'lab', uri: uri! }) },
            close: () => manager.dispose()
        };
    },
    gemini: async (env, target) => {
        // Gemini CLI's own MCP path: connectToMcpServer + discoverTools, then the tool invocation the CLI runs.
        const core: any = await import('@google/gemini-cli-core');
        const cfg = target?.url
            ? new core.MCPServerConfig(undefined, undefined, undefined, undefined, undefined, target.url, target.headers)
            : new core.MCPServerConfig(SERVER.command, SERVER.args, { ...process.env, ...env } as Record<string, string>);
        if (env.SEAMS_TIMEOUT_MS) cfg.timeout = Number(env.SEAMS_TIMEOUT_MS); // the "timeout" key of an mcpServers entry
        const ctx = { sanitizationConfig: {}, emitMcpDiagnostic: () => {}, isTrustedFolder: () => true };
        // roots: the CLI answers roots/list with its workspace directories and sends list_changed when one is added.
        const workspace = new core.WorkspaceContext(env.SEAMS_ROOTS_DIR ?? process.cwd());
        // subscribe: the CLI's McpClient wraps the same connection and registers the list_changed handlers
        // (resources/list_changed -> refreshResources). Gemini CLI has no resources/subscribe.
        const managed = env.SEAMS_SUBSCRIBE ? new core.McpClient('lab', cfg, workspace, ctx, false, '0.0.0') : undefined;
        if (managed) await managed.connect();
        const mcp = managed ? managed.client : await core.connectToMcpServer('0.0.0', 'lab', cfg, false, workspace, ctx);
        const bus = new core.MessageBus(new core.PolicyEngine(), false, true);
        const tools = Object.fromEntries((await core.discoverTools('lab', cfg, mcp, ctx, bus)).map((t: any) => [t.serverToolName ?? t.name, t]));
        return {
            version: versionOf('@google/gemini-cli-core'),
            call: async (name, args, options) => {
                const result = await tools[name].build(args).execute({ abortSignal: options?.signal ?? new AbortController().signal });
                return result.error ? { status: 'error', text: JSON.stringify(result.llmContent).slice(0, 2000) } : result.llmContent;
            },
            // What the CLI registers: prompts become slash commands, resources go to the @-mention registry that read_mcp_resource uses.
            extra: {
                // The FunctionDeclaration the CLI sends the model.
                'tools.list': async () => Object.entries(tools).map(([key, t]) => ({ key, def: { name: t.name, displayName: t.displayName, schema: plain(t.schema) } })),
                ...(env.SEAMS_ROOTS_DIR && { 'roots.set': async (arg?: string) => (JSON.parse(arg!) as { dir: string }[]).forEach(({ dir }) => workspace.getDirectories().includes(dir) || workspace.addDirectory(dir)) }),
                'prompts.list': async () => (await core.discoverPrompts('lab', mcp, ctx)).map((p: any) => p.name),
                'prompts.get': async arg => {
                    const { name, arguments: args } = pgArg(arg);
                    const p = (await core.discoverPrompts('lab', mcp, ctx)).find((x: any) => x.name === name);
                    if (!p) throw new Error(`prompt not discovered: ${name}`);
                    return p.invoke(args);
                },
                'resources.list': async () => (await core.discoverResources('lab', mcp, ctx)).map((r: any) => r.uri),
                'resources.read': async uri => {
                    if (!(await core.discoverResources('lab', mcp, ctx)).some((r: any) => r.uri === uri)) throw new Error(`resource not discovered: ${uri}`);
                    return mcp.readResource({ uri: uri! });
                }
            },
            close: () => (managed ? managed.disconnect() : mcp.close())
        };
    },
    'mcp-sdk': async (env, target) => {
        const { Client: McpClient } = await import('@modelcontextprotocol/client');
        const { StdioClientTransport } = await import('@modelcontextprotocol/client/stdio');
        // roots: capabilities.roots + a roots/list handler (serves the 2026-07-28 embedded request too), sendRootsListChanged.
        let roots = env.SEAMS_ROOTS_DIR ? rootsOf([env.SEAMS_ROOTS_DIR]) : undefined;
        // sampling: capabilities.sampling (with tools) + a sampling/createMessage handler (serves the 2026-07-28 embedded request too).
        const client = new McpClient({ name: 'seams-lab', version: '0.1.0' }, env.SEAMS_ELICIT || env.SEAMS_ROOTS || env.SEAMS_SAMPLING || env.SEAMS_LOGGING || env.SEAMS_COMPLETE ? { capabilities: { ...(env.SEAMS_ELICIT && { elicitation: { form: {} } }), ...(roots && { roots: { listChanged: true } }), ...(env.SEAMS_SAMPLING && { sampling: { tools: {} } }) }, versionNegotiation: { mode: pinVersion() ?? 'auto' } } : pinVersion() && { versionNegotiation: { mode: pinVersion()! } });
        if (env.SEAMS_SAMPLING) client.setRequestHandler('sampling/createMessage', req => sampleAnswer(req.params as never) as never);
        // elicit2: one handler serves both eras (2026-07-28 inputRequired is fulfilled through it and retried).
        if (env.SEAMS_ELICIT) client.setRequestHandler('elicitation/create', req => elicitAnswer(req.params as never) as never);
        if (roots) client.setRequestHandler('roots/list', () => ({ roots: roots!.map(({ uri, name }) => ({ uri, name })) }));
        if (target?.url) {
            const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/client');
            await client.connect(new StreamableHTTPClientTransport(new URL(target.url), { requestInit: { headers: target.headers } }));
        } else await client.connect(new StdioClientTransport({ ...SERVER, env: { ...process.env, ...env } as Record<string, string>, stderr: 'ignore' }));
        // subscribe: resources/subscribe on a 2025-era connection, a subscriptions/listen stream on 2026-07-28.
        const events: SubEvent[] = [];
        client.setNotificationHandler('notifications/resources/updated', n => void events.push({ kind: 'updated', uri: n.params.uri }));
        client.setNotificationHandler('notifications/resources/list_changed', () => void events.push({ kind: 'list_changed' }));
        // logging: a notifications/message handler; setLoggingLevel. completion: client.complete.
        client.setNotificationHandler('notifications/message', n => void events.push({ kind: 'log', ...n.params }));
        let listen: { close(): Promise<void> } | undefined;
        const modern = () => client.getProtocolEra() === 'modern';
        return {
            version: versionOf('@modelcontextprotocol/client'),
            events,
            call: (name, args, options) => client.callTool({ name, arguments: args }, { signal: options?.signal, ...(env.SEAMS_TIMEOUT_MS && { timeout: Number(env.SEAMS_TIMEOUT_MS) }), ...(env.SEAMS_PROGRESS_RESET && { resetTimeoutOnProgress: true, onprogress: () => {} }) }),
            // v2: list* without a cursor follows nextCursor to the end.
            extra: {
                'tools.list': async () => (await client.listTools()).tools,
                'prompts.list': () => client.listPrompts(),
                'prompts.get': arg => client.getPrompt(pgArg(arg)),
                'resources.list': () => client.listResources(),
                'resources.templates': () => client.listResourceTemplates(),
                'resources.read': uri => client.readResource({ uri: uri! }),
                'resources.subscribe': async uri => (modern() ? (listen = await client.listen({ resourceSubscriptions: [uri!], resourcesListChanged: true })) : client.subscribeResource({ uri: uri! })),
                'resources.unsubscribe': async uri => (modern() ? listen?.close() : client.unsubscribeResource({ uri: uri! })),
                ...(roots && { 'roots.set': async (arg?: string) => ((roots = JSON.parse(arg!)), client.sendRootsListChanged()) }),
                'logging.events': async () => {},
                'logging.setLevel': level => client.setLoggingLevel(level as never),
                complete: arg => client.complete(JSON.parse(arg!))
            },
            close: () => client.close()
        };
    }
};

const settle = async (p: Promise<unknown>, capMs: number) => {
    const t0 = Date.now();
    const pending = Symbol('pending');
    try {
        const value = await Promise.race([p, new Promise(r => setTimeout(() => r(pending), capMs))]);
        const durationMs = Date.now() - t0;
        return value === pending ? { state: 'pending' as const, durationMs } : { state: 'resolved' as const, value, durationMs };
    } catch (error) {
        return { state: 'rejected' as const, error: error instanceof Error ? error.message : String(error), durationMs: Date.now() - t0 };
    }
};

// What the caller sees for a tool error: a thrown error, an isError result, or a status: "error" message.
const errorShape = (value: unknown) => {
    const v = value as { isError?: boolean; status?: string } | undefined;
    if (v?.isError === true) return 'isError result';
    if (v?.status === 'error') return 'error status';
    return 'success';
};

type Settled = Awaited<ReturnType<typeof settle>>;
// One short label for any settled call: "rejected: <message>", "pending", or the tool-error shape of a result.
const describe = (r: Settled) => (r.state === 'rejected' ? `rejected: ${r.error.slice(0, 80)}` : r.state === 'pending' ? 'pending' : errorShape(r.value));

// Scenario "session": a Streamable HTTP server that keeps sessions restarts between calls, so the old
// session id gets 404. The spec says the client must then start a new session.
async function runSession(clientName: string, make: (env: Record<string, string>, target?: Target) => Promise<Client>, capMs: number): Promise<Result> {
    const { spawn } = await import('node:child_process');
    const port = 41000 + (process.pid % 2000);
    const start = () =>
        new Promise<import('node:child_process').ChildProcess>((resolve, reject) => {
            const p = spawn(path.join(ROOT, 'node_modules/.bin/tsx'), [path.join(ROOT, 'server/server-v1.ts'), '--port', String(port)], { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
            p.stderr!.on('data', d => String(d).includes('listening') && resolve(p));
            p.on('exit', code => reject(new Error(`session server exited with code ${code}`)));
        });
    const stop = (p: import('node:child_process').ChildProcess) => new Promise(r => (p.once('exit', r), process.kill(-p.pid!, 'SIGKILL')));
    let server = await start();
    const client = await make({}, { url: `http://127.0.0.1:${port}/mcp` });
    const base = { client: clientName, clientVersion: client.version, scenario: 'session', transport: 'http' as const };
    try {
        if (client.unsupported?.includes('session')) return { ...base, outcome: 'unsupported', durationMs: 0, detail: null };
        const before = await settle(client.call('echo', { text: 'before' }), Math.min(capMs, 20_000));
        await stop(server);
        server = await start();
        const after = [];
        for (let i = 0; i < 2; i++) after.push(await settle(client.call('echo', { text: `after-${i}` }), Math.min(capMs, 20_000)));
        const ok = after.filter(r => r.state === 'resolved' && errorShape(r.value) === 'success').length;
        const outcome = describe(before) !== 'success' ? `broken before restart: ${describe(before)}` : ok === after.length ? 'new session' : ok > 0 ? 'new session on a later call' : `stays dead: ${describe(after[0])}`;
        return { ...base, outcome, durationMs: after.reduce((a, r) => a + r.durationMs, 0), detail: { before, after } };
    } finally {
        await client.close().catch(() => {});
        await stop(server).catch(() => {});
    }
}

// Scenario "auth401" (not nightly): authorization failures over Streamable HTTP (basic/authorization, 2025-11-25)
// against server/server.ts --stateful with SEAMS_AUTH=1. The adapter passes "Authorization: Bearer lab-token" as a
// static header (Target.headers). a: tools/call with the valid token. b: the server revokes the token (every /mcp
// request gets 401 + WWW-Authenticate invalid_token with resource_metadata), then restores it: does the same client
// recover? c: a fresh client, tools/call answered 403 insufficient_scope. For b and c: what the caller sees, the requests
// the server got during the call (+1 s; more than 3 tools/call = loop) and whether the client fetched the PRM. A static-token
// client that only surfaces the error is fine; a hang, a loop, a swallowed result or an error with no hint of the
// HTTP status is a finding.
async function runAuth401(clientName: string, make: (env: Record<string, string>, target?: Target) => Promise<Client>): Promise<Result> {
    const { spawn } = await import('node:child_process');
    const port = 45000 + (process.pid % 2000);
    const eventLog = path.join(mkdtempSync(path.join(tmpdir(), 'seams-')), 'events.log');
    writeFileSync(eventLog, '');
    const server = await new Promise<import('node:child_process').ChildProcess>((resolve, reject) => {
        const p = spawn(path.join(ROOT, 'node_modules/.bin/tsx'), [path.join(ROOT, 'server/server.ts'), '--http', '--port', String(port), '--stateful'], { stdio: ['ignore', 'ignore', 'pipe'], detached: true, env: { ...process.env, SEAMS_AUTH: '1', SEAMS_EVENT_LOG: eventLog } });
        p.stderr!.on('data', d => String(d).includes('listening') && resolve(p));
        p.on('exit', code => reject(new Error(`auth server exited with code ${code}`)));
    });
    const target = { url: `http://127.0.0.1:${port}/mcp`, headers: { Authorization: 'Bearer lab-token' } };
    const setMode = (mode: string) => fetch(`http://127.0.0.1:${port}/seams/auth?mode=${mode}`, { method: 'POST' });
    const seen = () => readFileSync(eventLog, 'utf8').split('\n').filter(l => l.startsWith('auth '));
    const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
    const close = (c?: Client) => c && Promise.race([c.close().catch(() => {}), sleep(15_000)]);
    const base = { client: clientName, clientVersion: 'unknown', scenario: 'auth401', transport: 'http' as const };
    const t0 = Date.now();
    const cap = 20_000;
    // "status shown": the text names 401/403 or Unauthorized/Forbidden; "body only": just the server's error code
    // (invalid_token, insufficient scope) or the word auth; "no auth hint": nothing that says authorization failed.
    const hint = (t: string) => (/\b40[13]\b|unauthori[sz]ed|forbidden/i.test(t) ? 'status shown' : /invalid.token|insufficient.scope|auth/i.test(t) ? 'body only' : 'no auth hint');
    const verdict = (r: Settled) =>
        r.state === 'pending' ? `hangs (>${cap / 1000} s)` : r.state === 'rejected' ? `rejected, ${hint(r.error)}` : errorShape(r.value) !== 'success' ? `error value, ${hint(JSON.stringify(r.value))}` : 'swallowed as success';
    // What one call does under a mode, and which requests the server saw while it ran.
    const phase = async (client: Client, mode: string, city: string) => {
        await setMode(mode);
        const n0 = seen().length;
        const r = await settle(client.call('weather', { city }), cap);
        await sleep(1000);
        const lines = seen().slice(n0);
        const requests = lines.filter(l => / \/mcp /.test(l)).length;
        const prm = lines.some(l => l.includes('/.well-known/oauth-protected-resource'));
        const byKind = Object.entries(lines.reduce<Record<string, number>>((m, l) => ((k => ((m[k] = (m[k] ?? 0) + 1), m))(l.split(' authz=')[0].slice(5).replace(/response:.*/, 'response') + ' ' + l.split('-> ')[1])), {})).map(([k, n]) => `${k} x${n}`);
        // A loop is the call itself retried; a lazy client's reconnect (initialize, tools/list, GET) is not.
        const calls = lines.filter(l => / \/mcp tools\/call /.test(l)).length;
        return { verdict: `${verdict(r)}${calls > 3 ? ', loop' : ''}`, requests, calls, prm, byKind, call: r.state === 'rejected' ? { ...r, error: r.error.slice(0, 600) } : r.state === 'resolved' ? { ...r, value: JSON.stringify(r.value).slice(0, 600) } : r };
    };
    let first: Client | undefined;
    let second: Client | undefined;
    // A client that never sent the token can't take static headers through its adapter.
    const noHeaders = () => !seen().some(l => l.includes('authz=valid'));
    try {
        const made = await settle(make({}, target), 30_000);
        if (made.state !== 'resolved') return { ...base, outcome: noHeaders() ? 'n/a: no headers' : `CONNECT FAILS: ${made.state === 'rejected' ? made.error.slice(0, 160) : 'pending'}`, durationMs: Date.now() - t0, detail: { made, requests: seen() } };
        first = made.value as Client;
        base.clientVersion = first.version;
        if (first.unsupported?.includes('session')) return { ...base, outcome: 'unsupported (no HTTP)', durationMs: 0, detail: null };
        const a = await settle(first.call('weather', { city: 'a-valid' }), cap);
        if (describe(a) !== 'success') return { ...base, outcome: noHeaders() ? 'n/a: no headers' : `a: ${describe(a)}`, durationMs: Date.now() - t0, detail: { a, requests: seen() } };
        const b = await phase(first, '401', 'b-revoked');
        await setMode('ok');
        const after = await settle(first.call('weather', { city: 'b-restored' }), cap);
        const recovers = describe(after) === 'success' ? 'recovers' : `stays broken: ${describe(after)}`;
        const madeC = await settle(make({}, target), 30_000);
        if (madeC.state === 'resolved') second = madeC.value as Client;
        const c = second ? await phase(second, '403', 'c-scope') : { verdict: `fresh client failed: ${madeC.state}`, requests: 0, calls: 0, prm: false, byKind: [], call: madeC };
        const fmt = (p: typeof b) => `${p.verdict}, ${p.calls} calls/${p.requests} req, PRM ${p.prm ? 'yes' : 'no'}`;
        return { ...base, outcome: `a: ok; b: ${fmt(b)}; then ${recovers}; c: ${fmt(c)}`, durationMs: Date.now() - t0, detail: { b, after, c } };
    } finally {
        await close(first);
        await close(second);
        await new Promise(r => (server.once('exit', r), process.kill(-server.pid!, 'SIGKILL'))).catch(() => {});
    }
}

// Scenario "httptransport" (not nightly): Streamable HTTP rules (basic/transports, 2025-11-25) against the hand-written
// server/transport_server.ts, 2025 era. One client per server mode (no mode named sse: FastMCP picks the legacy SSE transport for a URL ending in /sse): stream (calls echo, pingme, drop_end, drop_cut),
// noget (GET -> 405; echo, idle, echo), json (application/json answers; echo x2). Cases:
// a: DELETE with Mcp-Session-Id on close (SHOULD); b: 405 on GET, client keeps working (server MUST 405 or SSE);
// c: 202 + empty body for notifications and the client's response to a server ping (MUST); d: response stream closed
// (end) or cut (TCP) after an event with id and retry: 500 -> GET + Last-Event-ID (SHOULD), waits retry (MUST), or a
// clean failure; a hang is a finding; e: client MUST support application/json and SSE answers; f: MCP-Protocol-Version
// on every request after initialize (MUST, 2025-06-18+), plus the other client MUSTs the log shows: Mcp-Session-Id on
// every later request, POST Accept lists application/json and text/event-stream, GET Accept lists text/event-stream.
type TEvent = { t: number; http?: string; mode: string; sid: string | null; pv?: string | null; accept?: string | null; lastEventId?: string | null; kind?: string; tool?: string | null; note?: string; version?: string; asked?: string; eventId?: string };
async function runHttpTransport(clientName: string, make: (env: Record<string, string>, target?: Target) => Promise<Client>, capMs: number): Promise<Result> {
    const { spawn } = await import('node:child_process');
    const port = 43000 + (process.pid % 2000);
    const eventLog = path.join(mkdtempSync(path.join(tmpdir(), 'seams-')), 'events.log');
    const server = await new Promise<import('node:child_process').ChildProcess>((resolve, reject) => {
        const p = spawn(path.join(ROOT, 'node_modules/.bin/tsx'), [path.join(ROOT, 'server/transport_server.ts'), '--port', String(port)], { stdio: ['ignore', 'ignore', 'pipe'], detached: true, env: { ...process.env, SEAMS_EVENT_LOG: eventLog } });
        p.stderr!.on('data', d => String(d).includes('listening') && resolve(p));
        p.on('exit', code => reject(new Error(`transport server exited with code ${code}`)));
    });
    const base = { client: clientName, clientVersion: 'unknown', scenario: 'httptransport', transport: 'http' as const };
    const t0 = Date.now();
    const cap = Math.min(capMs, 20_000);
    const ok = (r: Settled, re: RegExp) => r.state === 'resolved' && re.test(JSON.stringify(r.value));
    const runs: Record<string, Record<string, Settled> & { connect?: Settled }> = {};
    const calls: Record<string, [string, Record<string, unknown>][]> = {
        stream: [['echo', { text: 'one' }], ['pingme', {}], ['drop_end', {}], ['drop_cut', {}]],
        noget: [['echo', { text: 'one' }], ['idle', {}], ['echo', { text: 'two' }]],
        json: [['echo', { text: 'one' }], ['echo', { text: 'two' }]]
    };
    try {
        for (const [mode, steps] of Object.entries(calls)) {
            const r: (typeof runs)[string] = (runs[mode] = {});
            const connecting = make({}, { url: `http://127.0.0.1:${port}/mcp/${mode}` });
            r.connect = await settle(connecting, cap);
            if (r.connect.state !== 'resolved') {
                if (r.connect.state === 'pending') connecting.then(c => c.close(), () => {});
                continue;
            }
            const client = r.connect.value as Client;
            base.clientVersion = client.version;
            if (client.unsupported?.includes('session')) return { ...base, outcome: 'unsupported (no HTTP)', durationMs: 0, detail: null };
            for (const [i, [tool, args]] of steps.entries()) {
                if (tool === 'idle') await new Promise(res => setTimeout(res, 1500));
                else r[`${i}:${tool}`] = await settle(client.call(tool, args), cap);
            }
            r.close = await settle(client.close(), 15_000);
            await new Promise(res => setTimeout(res, 1000));
        }
        const ev: TEvent[] = existsSync(eventLog) ? readFileSync(eventLog, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
        const sessionsOf = (mode: string) => ev.filter(e => e.note === 'session' && e.mode === mode);
        const reqs = (mode: string) => ev.filter(e => e.http && e.mode === mode);
        const res: Record<string, string> = {};
        const connectFail = (mode: string) => {
            const c = runs[mode]?.connect;
            return !c || c.state === 'resolved' ? '' : c.state === 'pending' ? 'CONNECT HANGS' : `connect fails: ${c.error.slice(0, 80)}`;
        };
        // a
        const sseSessions = sessionsOf('stream');
        const deleted = sseSessions.filter(s => ev.some(e => e.http === 'DELETE' && e.sid === s.sid));
        res.a = connectFail('stream') || (!sseSessions.length ? 'no session' : deleted.length === sseSessions.length ? `DELETE sent (${deleted.length}/${sseSessions.length})` : `no DELETE (${deleted.length}/${sseSessions.length} sessions)`);
        // b
        const nb = runs.noget ?? {};
        const gets = reqs('noget').filter(e => e.http === 'GET' && !e.lastEventId).length;
        const bOk = ['0:echo', '2:echo'].filter(k => nb[k] && ok(nb[k], /echo:(one|two)/)).length;
        res.b = connectFail('noget') || `${bOk === 2 ? 'works' : `BROKEN (${['0:echo', '2:echo'].map(k => (nb[k] ? describe(nb[k]) : '-')).join(', ')})`} after ${gets} GET->405`;
        // c
        const ss = runs.stream ?? {};
        const ping = ss['1:pingme'];
        const notif = ev.filter(e => e.kind === 'notifications/initialized').length;
        res.c = connectFail('stream') || (ping && ok(ping, /client answered ping/) ? `ok (initialized x${notif}, ping response -> 202)` : ping && ok(ping, /no answer to ping/) ? 'ping NOT answered' : `pingme ${ping ? describe(ping) : '-'}`);
        // d
        const drop = (k: string, tool: string) => {
            const r = ss[k];
            if (!r) return '-';
            const d = ev.find(e => e.note === 'drop' && e.tool === tool);
            const resume = d && ev.find(e => e.http === 'GET' && e.lastEventId === d.eventId);
            const resent = ev.filter(e => e.kind === 'tools/call' && e.tool === tool).length > 1;
            const wait = d && resume ? ` after ${resume.t - d.t} ms${resume.t - d.t < 500 ? ' (IGNORES retry: 500)' : ''}` : '';
            if (r.state === 'pending') return `HANGS${resume ? ' (resumed GET sent)' : ''}`;
            if (ok(r, /replayed after resume/)) return `resumed via GET Last-Event-ID${wait}`;
            if (ok(r, /answered the re-sent request/)) return 're-sent the POST';
            return `${describe(r)}${resume ? ' (GET sent)' : resent ? ' (re-sent)' : ''}`;
        };
        res.d = connectFail('stream') || `end: ${drop('2:drop_end', 'drop_end')}; cut: ${drop('3:drop_cut', 'drop_cut')}`;
        // e
        const nj = runs.json ?? {};
        const eOk = ['0:echo', '1:echo'].filter(k => nj[k] && ok(nj[k], /echo:(one|two)/)).length;
        res.e = connectFail('json') || (eOk === 2 ? 'ok' : `BROKEN (${['0:echo', '1:echo'].map(k => (nj[k] ? describe(nj[k]) : '-')).join(', ')})`);
        if (runs.stream?.['0:echo'] && !ok(runs.stream['0:echo'], /echo:one/)) res.e += `; SSE echo ${describe(runs.stream['0:echo'])}`;
        // f and the other client MUSTs, over every request after initialize in a session the client opened
        const versionOf = new Map(ev.filter(e => e.note === 'session').map(e => [e.sid, e.version!]));
        const later = ev.filter(e => e.http && e.kind !== 'initialize' && e.kind !== 'server/discover');
        const withSession = later.filter(e => e.sid && versionOf.has(e.sid));
        const needPv = withSession.filter(e => versionOf.get(e.sid)! >= '2025-06-18');
        const badPv = needPv.filter(e => e.pv !== versionOf.get(e.sid));
        const versions = [...new Set(versionOf.values())].join(',');
        res.f = !needPv.length ? `n/a (negotiated ${versions || 'none'})` : badPv.length ? `MISSING/WRONG on ${badPv.length}/${needPv.length} (${[...new Set(badPv.map(e => `${e.http} ${e.kind ?? ''}: ${e.pv ?? 'none'}`.trim()))].slice(0, 3).join('; ')})` : `ok on ${needPv.length} (${versions})`;
        const must: string[] = [];
        const noSid = later.filter(e => !e.sid && ev.some(s => s.note === 'session' && s.mode === e.mode && s.t < e.t));
        if (noSid.length) must.push(`no Mcp-Session-Id on ${noSid.length} (${[...new Set(noSid.map(e => `${e.http} ${e.kind ?? ''}`.trim()))].join(', ')})`);
        const posts = ev.filter(e => e.http === 'POST');
        const badAccept = posts.filter(e => !/application\/json/.test(e.accept ?? '') || !/text\/event-stream/.test(e.accept ?? ''));
        if (badAccept.length) must.push(`POST Accept ${[...new Set(badAccept.map(e => e.accept ?? 'none'))].join(' | ')} on ${badAccept.length}/${posts.length}`);
        // Only GETs inside a session: a sessionless GET before initialize is a probe (mcp-use), not the listen stream.
        const badGet = ev.filter(e => e.http === 'GET' && e.sid && !/text\/event-stream/.test(e.accept ?? ''));
        if (badGet.length) must.push(`GET Accept ${[...new Set(badGet.map(e => e.accept ?? 'none'))].join(' | ')} on ${badGet.length}`);
        const outcome = `a: ${res.a}; b: ${res.b}; c: ${res.c}; d: ${res.d}; e: ${res.e}; f: ${res.f}; other MUSTs: ${must.join('; ') || 'ok'}`;
        return { ...base, outcome, durationMs: Date.now() - t0, detail: { runs, sessions: ev.filter(e => e.note === 'session'), requests: ev.filter(e => e.http).length, events: ev.slice(0, 120) } };
    } finally {
        await new Promise(r => (server.once('exit', r), process.kill(-server.pid!, 'SIGKILL'))).catch(() => {});
    }
}

// Scenario "stdiotransport" (not nightly): stdio rules (basic/transports, lifecycle shutdown; 2025-11-25) against the
// hand-written server/stdio_server.mjs, one client and one server per case. Most cases are client robustness against a
// server that breaks the rules: only a hang, a crash, a lost valid message or a server left running is a finding.
// a: non-JSON lines on stdout (server MUST NOT) -> valid messages still processed; b: CRLF line endings; c: a 2 MiB
// single-line answer, then echo; d: 10 MB of stderr during a call (server MAY log there) -> no deadlock; e: server
// closes stdout and keeps running -> the pending call fails, no hang; f: server ignores stdin EOF -> client closes stdin,
// waits, SIGTERM, SIGKILL (SHOULD), measured from close(); f2: also ignores SIGTERM; g: server exits with code 3
// mid-call -> the pending call fails promptly. Every case: is each server process gone 12 s after close()?
type SEvent = { t: number; pid: number; recv?: string; note?: string; mb?: number; ms?: number };
async function runStdioTransport(clientName: string, make: (env: Record<string, string>, target?: Target) => Promise<Client>, capMs: number): Promise<Result> {
    const { execFileSync } = await import('node:child_process');
    const dir = mkdtempSync(path.join(tmpdir(), 'seams-'));
    const base = { client: clientName, clientVersion: 'unknown', scenario: 'stdiotransport', transport: 'stdio' as const };
    const t0 = Date.now();
    const cap = Math.min(capMs, 15_000);
    const saved = { ...SERVER };
    const steps: Record<string, [string, Record<string, unknown>][]> = {
        a: [['echo', { text: 'one' }], ['echo', { text: 'two' }]],
        b: [['echo', { text: 'one' }], ['echo', { text: 'two' }]],
        c: [['big', {}], ['echo', { text: 'after' }]],
        d: [['flood', {}], ['echo', { text: 'after' }]],
        e: [['closeout', {}]],
        f: [['echo', { text: 'one' }]],
        f2: [['echo', { text: 'one' }]],
        g: [['die', {}]]
    };
    const alive = (pid: number) => {
        try {
            return process.kill(pid, 0);
        } catch {
            return false;
        }
    };
    const ps = (pid: number) => {
        try {
            return execFileSync('ps', ['-o', 'ppid=,stat=', '-p', String(pid)]).toString().trim();
        } catch {
            return '';
        }
    };
    type Run = { connect?: Settled; calls: Record<string, Settled>; close?: Settled; closeAt?: number; gone: Record<number, number | string>; ev: SEvent[] };
    const runs: Record<string, Run> = {};
    try {
        for (const [c, calls] of Object.entries(steps)) {
            const log = path.join(dir, `${c}.log`);
            const events = (): SEvent[] => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
            Object.assign(SERVER, { command: process.execPath, args: [path.join(ROOT, 'server/stdio_server.mjs'), c, log] });
            const r: Run = (runs[c] = { calls: {}, gone: {}, ev: [] });
            const connecting = make({});
            r.connect = await settle(connecting, 30_000);
            if (r.connect.state === 'resolved') {
                const client = r.connect.value as Client;
                base.clientVersion = client.version;
                for (const [i, [tool, args]] of calls.entries()) r.calls[`${i}:${tool}`] = await settle(client.call(tool, args), cap);
                r.closeAt = Date.now();
                const closing = settle(client.close(), 20_000);
                // Watch every server process of this case until it is gone, 12 s at most, while close() runs.
                const pids = [...new Set(events().filter(e => e.note === 'start').map(e => e.pid))];
                while (pids.some(p => r.gone[p] === undefined) && Date.now() - r.closeAt < 12_000) {
                    for (const p of pids) if (r.gone[p] === undefined && !alive(p)) r.gone[p] = Date.now() - r.closeAt;
                    await new Promise(res => setTimeout(res, 50));
                }
                for (const p of pids)
                    if (r.gone[p] === undefined) {
                        const [ppid, stat] = ps(p).split(/\s+/);
                        r.gone[p] = stat?.startsWith('Z') ? 'zombie' : `running (ppid ${ppid === '1' ? '1, orphan' : ppid})`;
                    }
                r.close = await closing;
            } else if (r.connect.state === 'pending') connecting.then(cl => cl.close(), () => {});
            r.ev = events();
            for (const e of r.ev) if (e.note === 'start' && alive(e.pid)) try { process.kill(e.pid, 'SIGKILL'); } catch {}
        }
    } finally {
        Object.assign(SERVER, saved);
    }
    const res: Record<string, string> = {};
    const ok = (s: Settled | undefined, re: RegExp) => s?.state === 'resolved' && re.test(JSON.stringify(s.value));
    const call = (s: Settled | undefined, re: RegExp) => (!s ? '-' : ok(s, re) ? 'ok' : s.state === 'pending' ? `HANGS (${cap} ms)` : s.state === 'rejected' ? `rejected: ${s.error.slice(0, 100)}` : `wrong: ${JSON.stringify(s.value ?? null).slice(0, 80)}`);
    for (const [c, r] of Object.entries(runs)) {
        const cs = Object.values(r.calls);
        if (r.connect?.state !== 'resolved') res[c] = r.connect?.state === 'pending' ? 'CONNECT HANGS' : `connect fails: ${r.connect?.state === 'rejected' ? r.connect.error.slice(0, 100) : '?'}`;
        else if (c === 'a' || c === 'b') res[c] = `one ${call(cs[0], /echo:one/)}, two ${call(cs[1], /echo:two/)}`;
        else if (c === 'c') {
            const len = cs[0]?.state === 'resolved' ? (/(x+)END-OF-BIG/.exec(JSON.stringify(cs[0].value))?.[1].length ?? -10) + 10 : 0;
            res[c] = `${cs[0]?.state === 'resolved' ? (len === 2 * 1024 * 1024 ? `2 MiB in ${cs[0].durationMs} ms` : /larger \(2097152 characters\)/.test(JSON.stringify(cs[0].value)) ? `2 MiB stored in a file for the model (${cs[0].durationMs} ms)` : `TRUNCATED (${len} chars)`) : call(cs[0], /END-OF-BIG/)}; next ${call(cs[1], /echo:after/)}`;
        } else if (c === 'd') {
            const mb = Math.max(0, ...r.ev.filter(e => e.note === 'flood').map(e => e.mb!));
            res[c] = `${ok(cs[0], /flood: done/) ? `ok in ${cs[0].durationMs} ms` : `${call(cs[0], /flood: done/)} (server wrote ${mb} MB of stderr)`}; next ${call(cs[1], /echo:after/)}`;
        } else if (c === 'e' || c === 'g') {
            const s = cs[0];
            const err = s?.state === 'rejected' ? s.error : s?.state === 'resolved' && errorShape(s.value) !== 'success' ? `${errorShape(s.value)}: ${JSON.stringify(s.value)}` : undefined;
            res[c] = err ? `fails in ${s!.durationMs} ms: ${err.slice(0, 100)}` : call(s, /$^/);
        }
        else {
            // f, f2: what the server saw after close(), from its own log, and when it was gone.
            const at = (note: string) => r.ev.find(e => e.note === note && e.t >= r.closeAt!);
            const rel = (e?: SEvent) => (e ? `+${e.t - r.closeAt!} ms` : 'never');
            const gone = Object.values(r.gone);
            res[c] = `${call(cs[0], /echo:one/) === 'ok' ? '' : `call ${call(cs[0], /echo:one/)}; `}stdin closed ${rel(at('stdin eof'))}, SIGTERM ${rel(at('SIGTERM'))}${at('SIGINT') ? `, SIGINT ${rel(at('SIGINT'))}` : ''}, gone ${gone.map(g => (typeof g === 'number' ? `+${g} ms` : g.toUpperCase())).join(', ') || '?'}; close() ${r.close ? (r.close.state === 'pending' ? 'HANGS' : `${r.close.durationMs} ms`) : '-'}`;
        }
        const left = Object.values(r.gone).filter(g => typeof g === 'string');
        if (left.length && c !== 'f' && c !== 'f2') res[c] += `; server ${left.join(', ').toUpperCase()} after close`;
    }
    const outcome = Object.entries(res).map(([k, v]) => `${k}: ${v}`).join('; ');
    return { ...base, outcome, durationMs: Date.now() - t0, detail: { runs: Object.fromEntries(Object.entries(runs).map(([c, r]) => [c, { ...r, connect: r.connect && { ...r.connect, value: undefined }, calls: Object.fromEntries(Object.entries(r.calls).map(([k, s]) => [k, s.state === 'resolved' ? { ...s, value: JSON.stringify(s.value ?? null).slice(0, 300) } : s])), ev: r.ev.filter(e => e.note !== 'flood').slice(0, 40) }])) } };
}

// Scenario "oldserver": run with SEAMS_SERVER_CMD='["python3","server/old_server.py"]' and OLD_PROTOCOL
// (default 2024-11-05). The server only speaks that version, so the handshake itself is under test:
// connect gets its own timeout, and the server log shows what the client sent.
async function runOldServer(clientName: string, make: (env: Record<string, string>, target?: Target) => Promise<Client>, capMs: number): Promise<Result> {
    const version = process.env.OLD_PROTOCOL ?? '2024-11-05';
    const eventLog = path.join(mkdtempSync(path.join(tmpdir(), 'seams-')), 'events.log');
    const base = { client: clientName, clientVersion: 'unknown', scenario: 'oldserver', transport: 'stdio' as const };
    const sent = () => {
        const lines = existsSync(eventLog) ? readFileSync(eventLog, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l) as { method: string; protocolVersion?: string }) : [];
        const methods = lines.map(l => l.method);
        const known = new Set(['initialize', 'notifications/initialized', 'ping', 'tools/list', 'tools/call', 'notifications/cancelled']);
        return {
            discoverFirst: methods[0] === 'server/discover',
            requested: [...new Set(lines.filter(l => l.method === 'initialize').map(l => l.protocolVersion))].join(','),
            initialized: methods.includes('notifications/initialized'),
            extra: [...new Set(methods.filter(m => !known.has(m)))],
            methods
        };
    };
    const tail = (s: ReturnType<typeof sent>) =>
        `asked ${s.requested || 'no initialize'}${s.discoverFirst ? ', discover first' : ''}${s.initialized ? '' : ', no initialized'}${s.extra.length ? `, also sent ${s.extra.join('+')}` : ''}`;
    const connecting = make({ SEAMS_EVENT_LOG: eventLog, OLD_PROTOCOL: version });
    const connect = await settle(connecting, Math.min(capMs, 30_000));
    if (connect.state === 'pending') connecting.then(c => c.close(), () => {}); // don't leak a late connect
    if (connect.state !== 'resolved') {
        const s = sent();
        const outcome = connect.state === 'pending' ? 'connect hangs' : `connect fails: ${connect.error.slice(0, 120)}`;
        return { ...base, outcome: `${outcome} (${tail(s)})`, durationMs: connect.durationMs, detail: { connect, sent: s } };
    }
    const client = connect.value as Client;
    try {
        const r = await settle(client.call('weather', { city: 'Oslo' }), Math.min(capMs, 30_000));
        const s = sent();
        const ok = r.state === 'resolved' && /weather in Oslo: sunny/.test(JSON.stringify(r.value));
        const outcome = ok ? `works (negotiated ${version})` : r.state === 'pending' ? 'call hangs' : `call fails: ${r.state === 'rejected' ? r.error.slice(0, 120) : JSON.stringify(r.value ?? null).slice(0, 120)}`;
        return { ...base, clientVersion: client.version, outcome: `${outcome} (${tail(s)})`, durationMs: r.durationMs, detail: { call: r, sent: s } };
    } finally {
        await client.close().catch(() => {});
    }
}

// Scenario "version" (not nightly): lifecycle version negotiation against server/old_server.py, every case on stdio
// and Streamable HTTP. v0618 / v0326: the server answers an older version than asked; on HTTP the client MUST send
// MCP-Protocol-Version on every later request and SHOULD send the negotiated one (the server 400s anything else on
// 2025-06-18). future: the answer is 2099-01-01; none: no protocolVersion at all (client SHOULD disconnect, a hang is
// a finding). reject: initialize -> -32602 and server/discover -> -32022, both listing only 2099-01-01 (clean error
// expected). retry: server/discover -> -32022 listing 2025-11-25, initialize works (2026-07-28 clients retry with it).
type VEvent = { method: string | null; protocolVersion?: string; metaVersion?: string; http?: string; pv?: string | null; sid?: string | null };
async function runVersion(clientName: string, make: (env: Record<string, string>, target?: Target) => Promise<Client>, capMs: number): Promise<Result> {
    const { spawn } = await import('node:child_process');
    const dir = mkdtempSync(path.join(tmpdir(), 'seams-'));
    const base = { client: clientName, clientVersion: 'unknown', scenario: 'version', transport: 'stdio' as const };
    const t0 = Date.now();
    const cap = Math.min(capMs, 20_000);
    const cases: [string, Record<string, string>][] = [
        ['v0618', { VERSION_MODE: 'old', OLD_PROTOCOL: '2025-06-18' }],
        ['v0326', { VERSION_MODE: 'old', OLD_PROTOCOL: '2025-03-26' }],
        ['future', { VERSION_MODE: 'future' }],
        ['none', { VERSION_MODE: 'none' }],
        ['reject', { VERSION_MODE: 'reject' }],
        ['retry', { VERSION_MODE: 'retry' }]
    ];
    const saved = { ...SERVER };
    const res: Record<string, string> = {};
    const detail: Record<string, unknown> = {};
    let http = true;
    try {
        Object.assign(SERVER, { command: 'python3', args: [path.join(ROOT, 'server/old_server.py')] });
        for (const [name, env] of cases)
            for (const t of ['stdio', 'http'] as const) {
                if (t === 'http' && !http) continue;
                const log = path.join(dir, `${name}-${t}.log`);
                let server: import('node:child_process').ChildProcess | undefined;
                let target: Target | undefined;
                if (t === 'http') {
                    const port = 45000 + (process.pid % 2000);
                    server = await new Promise((resolve, reject) => {
                        const p = spawn('python3', [path.join(ROOT, 'server/old_server.py'), '--http', String(port)], { stdio: ['ignore', 'ignore', 'pipe'], detached: true, env: { ...process.env, ...env, SEAMS_EVENT_LOG: log } });
                        p.stderr!.on('data', d => String(d).includes('listening') && resolve(p));
                        p.on('exit', code => reject(new Error(`old_server exited with code ${code}`)));
                    });
                    target = { url: `http://127.0.0.1:${port}/mcp` };
                }
                try {
                    const connecting = make({ ...env, SEAMS_EVENT_LOG: log }, target);
                    const connect = await settle(connecting, cap);
                    let label: string;
                    if (connect.state === 'pending') (connecting.then(c => c.close(), () => {}), (label = 'CONNECT HANGS'));
                    else if (connect.state === 'rejected') label = `connect fails: ${connect.error.replace(/\s+/g, ' ').slice(0, 100)}`;
                    else {
                        const client = connect.value as Client;
                        base.clientVersion = client.version;
                        if (t === 'http' && client.unsupported?.includes('session')) {
                            http = false;
                            await client.close().catch(() => {});
                            continue;
                        }
                        // Some adapters throw synchronously when the tool never loaded (mastra, genkit).
                        const r = await settle(Promise.resolve().then(() => client.call('weather', { city: 'Oslo' })), cap);
                        label = r.state === 'resolved' && /weather in Oslo: sunny/.test(JSON.stringify(r.value)) ? 'works' : r.state === 'pending' ? 'CALL HANGS' : `call fails: ${(r.state === 'rejected' ? r.error : JSON.stringify(r.value ?? null)).replace(/\s+/g, ' ').slice(0, 100)}`;
                        await settle(client.close(), 10_000);
                    }
                    const ev: VEvent[] = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
                    const asked = [...new Set(ev.filter(e => e.method === 'initialize').map(e => e.protocolVersion))].join(',');
                    const tags = [`asked ${asked || 'no initialize'}`];
                    if (ev.some(e => e.method === 'server/discover')) tags.push(`discover ${ev.find(e => e.method === 'server/discover')!.metaVersion ?? ''}`.trim());
                    // Header on every request after initialize (MUST on 2025-06-18+), and which values.
                    const later = ev.filter(e => e.http === 'POST' && e.method !== 'initialize' && e.method !== 'server/discover' && e.sid);
                    if (t === 'http' && later.length) tags.push(`header ${[...new Set(later.map(e => e.pv ?? 'none'))].join(',')} on ${later.length}`);
                    res[`${name}/${t}`] = `${label} (${tags.join('; ')})`;
                    detail[`${name}/${t}`] = ev.slice(0, 30);
                } finally {
                    if (server) await new Promise(r => (server!.once('exit', r), process.kill(-server!.pid!, 'SIGKILL'))).catch(() => {});
                }
            }
    } finally {
        Object.assign(SERVER, saved);
    }
    const outcome = Object.entries(res).map(([k, v]) => `${k}: ${v}`).join('; ');
    return { ...base, outcome, durationMs: Date.now() - t0, detail };
}

// elicit2 scenario: what every adapter's elicitation handler answers. The server's elicit_case tool puts
// "seams-case=<case> tag=<tag> delay=<ms>" in the message; drivers in other languages implement the same table.
// srvcancel: a slow handler that ran to its end leaves a line in the event log (absent when the client stopped it).
const handlerDone = (kind: string, c: string) => c === 'slow' && process.env.SEAMS_HANDLER_LOG && appendFileSync(process.env.SEAMS_HANDLER_LOG, `handler done ${kind} slow\n`);
export async function elicitAnswer(params: { message?: string; mode?: string }): Promise<{ action: 'accept' | 'decline' | 'cancel'; content?: Record<string, unknown> }> {
    // conformance elicitation-defaults: accept with empty content, the client is expected to fill in schema defaults.
    if (process.env.SEAMS_ELICIT_EMPTY) return { action: 'accept', content: {} };
    const [, c = '', tag = '', delay = '0'] = /seams-case=(\w+) tag=(\w+) delay=(\d+)/.exec(params.message ?? '') ?? [];
    await new Promise(r => setTimeout(r, Number(delay)));
    handlerDone('elicitation', c);
    if (c === 'decline' || c === 'cancel') return { action: c };
    if (c === 'throw') throw new Error('seams handler boom');
    if (c === 'url') return { action: 'accept' };
    if (c === 'invalid') return { action: 'accept', content: { name: tag, age: 'thirty' } };
    if (c === 'missing') return { action: 'accept', content: { age: 30 } };
    return { action: 'accept', content: { name: tag, age: 30 } };
}

// Spec 2025-11-25 client/elicitation and 2026-07-28 basic/patterns/mrtr. Cases: accept, decline, cancel; content that
// breaks requestedSchema (SHOULD validate); handler throws (a JSON-RPC error, not a hang); two parallel elicitations
// answered out of order (2026: inputs MUST NOT leak into a parallel request); cancel while the handler is busy;
// 2025 only: url mode to a client that declared form only (MUST answer -32602).
async function runElicit2(client: Client, base: Omit<Result, 'outcome' | 'durationMs' | 'detail'>, eventLog: string, capMs: number): Promise<Result> {
    const cap = Math.min(capMs, 25_000);
    const ask = async (c: string, tag: string, delay = 0, signal?: AbortSignal) => {
        const r = await settle(client.call('elicit_case', { case: c, tag, delay }, { signal }), cap);
        if (process.env.SEAMS_DEBUG) console.error(`[elicit2] ${c}/${tag}: ${r.state} ${r.durationMs} ms`);
        return r;
    };
    const textOf = (r: Settled) => (r.state === 'resolved' ? JSON.stringify(r.value) : r.state === 'rejected' ? r.error : 'pending');
    const parse = (r: Settled) => {
        const t = textOf(r).replace(/\\"/g, '"');
        const era = /elicit2 era=(\S+)/.exec(t)?.[1];
        const caps = /caps=(\S+?) (?:result|error)/.exec(t)?.[1];
        const result = /result=(\{.*?\})(?: state=| *"|$)/.exec(t)?.[1];
        const error = /error code=(\S+) ([^"]*)/.exec(t);
        const state = /state=(\S+?)"/.exec(t)?.[1];
        return { era, caps, result, error: error ? `${error[1]} ${error[2].slice(0, 80)}` : undefined, state, raw: t.slice(0, 300) };
    };
    // 2026-07-28: the retry MUST echo requestState exactly (the tool minted "state-<tag>").
    const label = (r: Settled, tag?: string) => {
        const p = parse(r);
        if (r.state === 'pending') return 'hangs';
        if (p.result) return p.result + (p.era === '2026-07-28' && tag && p.state !== `state-${tag}` ? ` (requestState ${p.state})` : '');
        if (p.error) return `server got error ${p.error}`;
        return `caller: ${describe(r)} ${p.raw.slice(0, 120)}`;
    };
    const cases: Record<string, string> = {};
    const t0 = Date.now();
    const a = await ask('accept', 'a');
    const era = parse(a).era ?? 'unknown';
    cases.accept = label(a, 'a');
    cases.decline = label(await ask('decline', 'b'), 'b');
    cases.cancel = label(await ask('cancel', 'c'), 'c');
    cases.invalid = label(await ask('invalid', 'd'), 'd');
    cases.missing = label(await ask('missing', 'm'), 'm');
    cases.throw = label(await ask('throw', 'e'));
    // Parallel: A answers after 700 ms, B after 50 ms.
    const [pa, pb] = await Promise.all([ask('accept', 'pa', 700), ask('accept', 'pb', 50)]);
    const own = (r: Settled, tag: string) => (parse(r).result?.includes(`"name":"${tag}"`) && (parse(r).era !== '2026-07-28' || parse(r).state === `state-${tag}`) ? 'ok' : label(r, tag));
    cases.parallel = `A ${own(pa, 'pa')}, B ${own(pb, 'pb')}`;
    // Cancel while the handler is busy (answers after 3 s), then check the client still works.
    if (client.unsupported?.includes('cancel')) cases.cancelBusy = 'unsupported';
    else {
        const noise: string[] = [];
        const onNoise = (e: unknown) => void noise.push(String((e as Error)?.message ?? e).slice(0, 120));
        process.on('unhandledRejection', onNoise);
        process.on('uncaughtException', onNoise);
        try {
            const ac = new AbortController();
            setTimeout(() => ac.abort(new Error('seams-lab abort')), 1000);
            const g = await ask('slow', 'g', 3000, ac.signal);
            await new Promise(r => setTimeout(r, 3500));
            const after = await ask('accept', 'h');
            const server = existsSync(eventLog) ? readFileSync(eventLog, 'utf8') : '';
            const late = /elicit_case g (answered|retry|error)[^\n]*/.exec(server)?.[0] ?? 'no answer or retry';
            // 2025 era: after the server cancelled its elicitation, a response for it SHOULD NOT arrive (basic/utilities/cancellation).
            const tail = server.slice(server.indexOf('elicit_case g '), server.indexOf('tool=elicit_case', server.indexOf('elicit_case g ')));
            const lateResponse = late.startsWith('elicit_case g error code=REQUEST_TIMEOUT') && /response id=/.test(tail) ? '; late response after cancel' : '';
            cases.cancelBusy = `call: ${g.state === 'rejected' ? 'rejected' : label(g)}; server: ${late.slice(0, 100)}${lateResponse}; after: ${parse(after).result?.includes('"name":"h"') ? 'healthy' : label(after)}${noise.length ? `; unhandled errors: ${noise.join(' | ')}` : ''}`;
        } finally {
            process.off('unhandledRejection', onNoise);
            process.off('uncaughtException', onNoise);
        }
    }
    if (era === 'legacy') cases.url = label(await ask('url', 'u'));
    const server = existsSync(eventLog) ? readFileSync(eventLog, 'utf8').trim().split('\n') : [];
    const outcome = `era ${era} caps ${parse(a).caps ?? '?'}; ` + Object.entries(cases).map(([k, v]) => `${k}: ${v}`).join('; ');
    return { ...base, outcome, durationMs: Date.now() - t0, detail: { cases, server: server.filter(l => /elicit_case|response id|cancelled/.test(l)) } };
}

// roots scenario: root directories with a space in the path, so a client that builds the URI from a path must encode it.
export const rootsOf = (dirs: string[]) => dirs.map(dir => ({ dir, uri: pathToFileURL(dir).href, name: path.basename(dir) }));

// Spec 2025-11-25 client/roots: a client with roots MUST declare the capability, answers roots/list, and with
// listChanged MUST send notifications/roots/list_changed when they change; without the capability it SHOULD answer
// -32601. Root URIs MUST be file://. 2026-07-28 (roots deprecated, SEP-2577): roots/list is an embedded inputRequired
// request, the capability is per request, and roots/list_changed is gone. roots: the adapter configures "proj a" through
// its public API, then adds "proj b" (extra 'roots.set'); rootsnone: no roots configured, the server sends roots/list anyway.
async function runRoots(client: Client, base: Omit<Result, 'outcome' | 'durationMs' | 'detail'>, eventLog: string, dirs: string[], configured: boolean): Promise<Result> {
    const readServer = () => (existsSync(eventLog) ? readFileSync(eventLog, 'utf8').trim().split('\n') : []);
    const ask = async () => {
        const r = await settle(client.call('list_roots', configured ? {} : { force: true }), 20_000);
        const t = (r.state === 'resolved' ? JSON.stringify(r.value) : r.state === 'rejected' ? r.error : '').replace(/\\"/g, '"');
        const era = /roots era=(\S+)/.exec(t)?.[1];
        const caps = /caps=(\S+?) (?:result|error|skipped)/.exec(t)?.[1];
        const at = t.indexOf('result={') + 7;
        let depth = 0, end = at;
        if (at > 6) for (; end < t.length && (end === at || depth > 0); end++) depth += t[end] === '{' ? 1 : t[end] === '}' ? -1 : 0;
        const result = at > 6 ? t.slice(at, end) : undefined;
        const error = /error code=(\S+) ([^"]*)/.exec(t);
        const label = r.state === 'pending' ? 'hangs' : result ? result : error ? `error ${error[1]} ${error[2].slice(0, 60)}` : /skipped/.test(t) ? 'skipped (no capability)' : `caller: ${describe(r)} ${t.slice(0, 120)}`;
        let uris: string[] | undefined;
        try {
            uris = result ? (JSON.parse(result).roots as { uri: string }[]).map(x => x.uri) : undefined;
        } catch {}
        return { r, era, caps, result, label, uris };
    };
    // (d) MUST be file://; a raw space is not a valid URI; it must name the configured directory.
    const badUris = (uris: string[]) =>
        uris.flatMap(u => {
            if (!u.startsWith('file://')) return [`not file:// (${u.slice(0, 40)})`];
            if (/\s/.test(u)) return [`unencoded space (${u.slice(-30)})`];
            try {
                return dirs.includes(fileURLToPath(u)) ? [] : [`unknown dir (${u.slice(-30)})`];
            } catch (e) {
                return [`unparsable (${(e as Error).message.slice(0, 40)})`];
            }
        });
    const want = rootsOf(dirs.slice(0, 1)).map(x => x.uri);
    const first = await ask();
    const era = first.era ?? 'unknown';
    const parts = [`era ${era} caps ${first.caps ?? '?'}`];
    if (!configured) {
        // (b) Without the roots capability: -32601 (SHOULD). A client that declares roots anyway is reported as such.
        const code = /^error (\S+)/.exec(first.label)?.[1];
        parts.push(first.caps && first.caps !== 'null' ? `declares roots unconfigured, answers ${first.label}` : code === '-32601' ? 'ok -32601' : code ? `wrong code ${first.label}` : first.uris ? `answers without capability ${first.label}` : first.label);
        return { ...base, outcome: parts.join('; '), durationMs: first.r.durationMs, detail: { first, server: readServer().filter(l => /list_roots|roots\/|response id/.test(l)) } };
    }
    // (a) the configured list, (d) valid URIs.
    const listOk = (uris: string[] | undefined, expect: string[]) => (!uris ? first.label : [...uris].sort().join() === [...expect].sort().join() ? 'ok' : `got ${JSON.stringify(uris).slice(0, 120)}`);
    parts.push(`list: ${listOk(first.uris, want)}`);
    const bad = badUris(first.uris ?? []);
    if (bad.length) parts.push(`uris: ${bad.join(', ')}`);
    // (c) change through the public API: list_changed (2025 era, if declared) and the new list on the next roots/list.
    const set = client.extra?.['roots.set'];
    let change: unknown;
    if (!set) parts.push('change: no API');
    else {
        const mark = readServer().length;
        const s = await settle(set(JSON.stringify(rootsOf(dirs))), 10_000);
        await new Promise(res => setTimeout(res, 1500));
        const notified = readServer().slice(mark).some(l => /roots\/list_changed/.test(l));
        const second = await ask();
        const listChangedDeclared = /listChanged":true/.test(first.caps ?? '');
        const n = era === '2026-07-28' ? (notified ? 'list_changed sent (not in 2026-07-28)' : 'no list_changed (none in 2026-07-28)') : notified ? 'list_changed' : listChangedDeclared ? 'NO list_changed (declared listChanged)' : 'no list_changed (not declared)';
        parts.push(`change: ${s.state === 'rejected' ? `set fails: ${s.error.slice(0, 80)}; ` : ''}${n}, relist ${listOk(second.uris, rootsOf(dirs).map(x => x.uri))}`);
        const bad2 = badUris(second.uris ?? []).filter(b => !bad.includes(b));
        if (bad2.length) parts.push(`uris after change: ${bad2.join(', ')}`);
        change = { s, notified, second };
    }
    return { ...base, outcome: parts.join('; '), durationMs: first.r.durationMs, detail: { first, change, server: readServer().filter(l => /list_roots|roots\/|response id/.test(l)) } };
}

// sampling scenario: what every adapter's sampling handler answers. The case is in the first message
// ("seams-case=<case>"); the echo is base64url JSON of the params the handler got, minus messages, so it survives
// any quoting on the way back. Drivers in other languages implement the same table.
export const SAMPLE_PNG = Buffer.from('fakepng').toString('base64');
export const sampleEcho = (params: Record<string, unknown>) => {
    const { messages, _meta, task, ...rest } = params;
    return `seams-echo ${Buffer.from(JSON.stringify(rest)).toString('base64url')}`;
};
export async function sampleAnswer(params: Record<string, any>): Promise<Record<string, unknown>> {
    const c = /seams-case=(\w+)/.exec(JSON.stringify(params.messages ?? ''))?.[1] ?? '';
    if (c === 'throw') throw new Error('seams sampling boom');
    if (c === 'slow') await new Promise(r => setTimeout(r, 3000));
    handlerDone('sampling', c);
    const content = c === 'image' ? { type: 'image', data: SAMPLE_PNG, mimeType: 'image/png' } : { type: 'text', text: sampleEcho(params) };
    return { role: 'assistant', content, model: 'seams-fake-model', stopReason: 'endTurn' };
}

// Spec 2025-11-25 client/sampling: a client that supports sampling MUST declare `sampling` (and `sampling.tools`
// to get tool-enabled requests); the result is role/content/model (stopReason optional); the client SHOULD let a
// human review the request. No capability: the server MUST NOT send; JSON-RPC answer for an unknown method is
// -32601 (the sampling page itself names no code). 2026-07-28: sampling deprecated (SEP-2577), an embedded
// inputRequired request, capability per request, and "the client MUST respect maxTokens".
// Cases: basic, params (every optional field reaches the handler), throw (an error, no hang), image result,
// tools (tools/toolChoice; needs sampling.tools). samplingnone: no handler configured, the server sends anyway.
async function runSampling(client: Client, base: Omit<Result, 'outcome' | 'durationMs' | 'detail'>, eventLog: string, configured: boolean): Promise<Result> {
    const readServer = () => (existsSync(eventLog) ? readFileSync(eventLog, 'utf8').trim().split('\n') : []);
    const jsonAfter = (t: string, key: string) => {
        const at = t.indexOf(`${key}={`);
        if (at < 0) return undefined;
        let depth = 0, end = at + key.length + 1;
        for (; end < t.length; end++) {
            depth += t[end] === '{' ? 1 : t[end] === '}' ? -1 : 0;
            if (depth === 0) break;
        }
        try {
            return JSON.parse(t.slice(at + key.length + 1, end + 1)) as Record<string, any>;
        } catch {
            return undefined;
        }
    };
    const ask = async (c: string, force = false) => {
        const r = await settle(client.call('sample_case', { case: c, ...(force && { force: true }) }), 25_000);
        const t = (r.state === 'resolved' ? JSON.stringify(r.value) : r.state === 'rejected' ? r.error : '').replace(/\\+"/g, '"');
        const era = /sampling era=(\S+)/.exec(t)?.[1];
        const caps = /caps=(\S+?) (?:sent|error|skipped)/.exec(t)?.[1];
        const sent = jsonAfter(t, 'sent');
        const result = jsonAfter(t, 'result');
        const echoB64 = /seams-echo ([A-Za-z0-9_-]+)/.exec(t)?.[1];
        let echo: Record<string, unknown> | undefined;
        try {
            echo = echoB64 ? JSON.parse(Buffer.from(echoB64, 'base64url').toString()) : undefined;
        } catch {}
        const error = /error code=(\S+) ([^"]*)/.exec(t);
        const label = r.state === 'pending' ? 'hangs' : result ? 'result' : error ? `error ${error[1]} ${error[2].slice(0, 70)}` : /skipped/.test(t) ? 'skipped (no capability)' : `caller: ${describe(r)} ${t.slice(0, 140)}`;
        return { r, era, caps, sent, result, echo, label, raw: t.slice(0, 600) };
    };
    type Asked = Awaited<ReturnType<typeof ask>>;
    // (a) required fields: role, content, model (stopReason is optional).
    const shape = (a: Asked, wantType: string) => {
        if (!a.result) return a.label;
        const res = a.result, content = Array.isArray(res.content) ? res.content[0] : res.content;
        const bad = [res.role !== 'assistant' && `role ${JSON.stringify(res.role)}`, typeof res.model !== 'string' && 'no model', content?.type !== wantType && `content ${JSON.stringify(content).slice(0, 60)}`].filter(Boolean);
        return bad.length ? bad.join(', ') : `ok${res.stopReason ? '' : ' (no stopReason)'}`;
    };
    // (b) fidelity: every field the server sent (but messages) as the handler saw it; key order doesn't matter.
    const canon = (v: unknown): string => (Array.isArray(v) ? `[${v.map(canon).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`).join(',')}}` : JSON.stringify(v));
    const fidelity = (a: Asked) => {
        if (!a.result) return a.label;
        if (!a.echo) return `no echo in result (${shape(a, 'text')})`;
        const diffs = Object.entries(a.sent ?? {}).filter(([k]) => k !== 'messages').flatMap(([k, v]) => {
            const got = a.echo![k];
            if (got === undefined) return [`${k} dropped`];
            return canon(got) === canon(v) ? [] : [`${k} ${canon(got).slice(0, 90)}`];
        });
        return diffs.length ? diffs.join(', ') : 'ok';
    };
    const t0 = Date.now();
    const cases: Record<string, string> = {};
    const first = await ask('basic');
    const era = first.era ?? 'unknown';
    const parts = [`era ${era} caps ${first.caps ?? '?'}`];
    if (!configured || /skipped/.test(first.label)) {
        // (d) No handler (or no sampling API at all): the server sends anyway; -32601 expected.
        const forced = await ask('basic', true);
        const code = /^error (\S+)/.exec(forced.label)?.[1];
        if (/Cannot request input 's'/.test(forced.raw)) forced.label = 'not sent (the 2026-07-28 server SDK will not embed it without the capability)';
        cases.forced = first.caps && first.caps !== 'null' ? `declares sampling unconfigured, answers ${forced.result ? shape(forced, 'text') : forced.label}` : code === '-32601' ? 'ok -32601' : code ? `wrong code ${forced.label}` : forced.result ? `answers without capability (${shape(forced, 'text')})` : forced.label;
        if (configured) parts.push('no sampling API');
        parts.push(`forced: ${cases.forced}`);
        return { ...base, outcome: parts.join('; '), durationMs: Date.now() - t0, detail: { first, forced, server: readServer().filter(l => /sample_case|response id/.test(l)) } };
    }
    cases.basic = shape(first, 'text');
    const params = await ask('params');
    cases.params = fidelity(params);
    const thrown = await ask('throw');
    cases.throw = thrown.result ? `result instead of error (${shape(thrown, 'text')})` : thrown.label;
    const image = await ask('image');
    cases.image = image.result ? shape(image, 'image') + (JSON.stringify(image.result).includes(SAMPLE_PNG) ? '' : ', data changed') : image.label;
    // (e) tools: sent even without sampling.tools (the server MUST NOT; this shows what the client does with it).
    const tools = await ask('tools', true);
    const toolsDeclared = /"tools"/.test(first.caps ?? '');
    cases.tools = `${toolsDeclared ? 'declared' : 'not declared'}; ${tools.result ? (tools.echo ? (tools.echo.tools ? `tools reach handler${canon(tools.echo.tools) === canon(tools.sent?.tools) ? '' : ` changed ${canon(tools.echo.tools).slice(0, 90)}`}${canon(tools.echo.toolChoice) === canon(tools.sent?.toolChoice) ? '' : `, toolChoice ${canon(tools.echo.toolChoice)}`}` : 'tools dropped before handler') : `result ${shape(tools, 'text')}`) : tools.label}`;
    const outcome = parts.concat(Object.entries(cases).map(([k, v]) => `${k}: ${v}`)).join('; ');
    return { ...base, outcome, durationMs: Date.now() - t0, detail: { first, params, thrown, image, tools, server: readServer().filter(l => /sample_case|response id/.test(l)) } };
}

// srvcancel scenario. Spec 2025-11-25 basic/utilities/cancellation: either side MAY cancel a request it sent; the
// receiver SHOULD stop processing and MUST NOT send a response for it; the sender SHOULD ignore a late one. Per kind
// the client handles (sampling, elicitation): (a) the server cancels a slow request 1 s in: response on the wire after
// the cancel? handler ran to its end?; (b) unhandled errors in the runner or error lines in the driver's stderr;
// (c) a new request of the same kind answers; (d) notifications/cancelled for an id never used, then a request answers.
// 2026-07-28 has no server-to-client requests (inputRequired), so srvcancel26 (era not forced) only runs (d) there.
async function runSrvCancel(client: Client, base: Omit<Result, 'outcome' | 'durationMs' | 'detail'>, eventLog: string, stderrFile: string): Promise<Result> {
    const readServer = () => (existsSync(eventLog) ? readFileSync(eventLog, 'utf8').trim().split('\n') : []);
    const call = async (args: Record<string, unknown>) => {
        const r = await settle(client.call('srvcancel_case', args), 25_000);
        return { r, t: (r.state === 'resolved' ? JSON.stringify(r.value) : r.state === 'rejected' ? r.error : '').replace(/\\+"/g, '"') };
    };
    const answer = (x: Awaited<ReturnType<typeof call>>) => (x.r.state === 'pending' ? 'hangs' : /answered \{/.test(x.t) ? 'ok' : /error code=(\S+ [^"]{0,70})/.exec(x.t)?.[1] ?? `caller: ${describe(x.r)} ${x.t.slice(0, 100)}`);
    const noise: string[] = [];
    const onNoise = (e: unknown) => void noise.push(String((e as Error)?.message ?? e).slice(0, 120));
    process.on('unhandledRejection', onNoise);
    process.on('uncaughtException', onNoise);
    const t0 = Date.now();
    try {
        const probe = await call({ mode: 'probe', tag: 'p' });
        const era = /srvcancel era=(\S+)/.exec(probe.t)?.[1] ?? 'unknown';
        const caps = /caps=(\{[^}]*\})/.exec(probe.t)?.[1] ?? '{}';
        const parts = [`era ${era}`];
        const cases: Record<string, string> = {};
        if (era === 'unknown') return { ...base, outcome: `probe: ${describe(probe.r)} ${probe.t.slice(0, 120)}`, durationMs: Date.now() - t0, detail: { probe } };
        if (base.scenario === 'srvcancel26' && era !== '2026-07-28') return { ...base, outcome: `era ${era} (see srvcancel)`, durationMs: Date.now() - t0, detail: { probe } };
        if (era === '2026-07-28') {
            const u = await call({ mode: 'unknown', tag: 'u' });
            const after = await settle(client.call('weather', { city: 'Oslo' }), 15_000);
            cases.unknown = `${/unknown sent/.test(u.t) ? 'sent' : u.t.slice(0, 100)}, after: ${after.state === 'resolved' && errorShape(after.value) === 'success' ? 'healthy' : describe(after)}`;
        } else {
            const kinds = (['sampling', 'elicitation'] as const).filter(k => JSON.parse(caps)[k]);
            if (!kinds.length) parts.push('no sampling or elicitation handler');
            for (const kind of kinds) {
                const k = kind[0];
                const mark = readServer().length;
                const c = await call({ kind, mode: 'cancel', tag: `${k}c` });
                const lines = readServer().slice(mark);
                const id = /^sent request id=(\S+) method=/.exec(lines.find(l => l.startsWith('sent request id=')) ?? '')?.[1];
                const cancelAt = lines.findIndex(l => l === `sent cancelled requestId=${id}`);
                const late = cancelAt < 0 ? undefined : lines.slice(cancelAt).find(l => / response id=/.test(l) && l.includes(`response id=${id} `));
                const done = lines.some(l => l === `handler done ${kind} slow`);
                const a = !id ? `no request sent (${c.t.slice(0, 80)})` : cancelAt < 0 ? 'server sent no cancel' : `${late ? `RESPONSE after cancel: ${late.replace(/^.*response id=\S+ /, '').slice(0, 80)}` : 'no response'}, handler ${done ? 'ran to end' : 'stopped'}`;
                const fast = await call({ kind, mode: 'fast', tag: `${k}f` });
                const unknown = await call({ kind, mode: 'unknown', tag: `${k}u` });
                cases[kind] = `(a) ${c.r.state === 'pending' ? 'call hangs; ' : ''}${a}; (c) after: ${answer(fast)}; (d) unknown id: ${answer(unknown)}`;
            }
        }
        // (b) errors logged by the client: unhandled in this process, or error lines in a driver's stderr.
        const errs = existsSync(stderrFile) ? readFileSync(stderrFile, 'utf8').split('\n').filter(l => !l.startsWith('[server]') && /error|exception|traceback|panic|unknown|warn/i.test(l)) : [];
        cases.errors = [noise.length && `unhandled: ${noise.join(' | ')}`, errs.length && `stderr: ${errs.slice(0, 3).map(l => l.slice(0, 140)).join(' | ')}`].filter(Boolean).join('; ') || 'none';
        const outcome = parts.concat(Object.entries(cases).map(([key, v]) => `${key}: ${v}`)).join('; ');
        return { ...base, outcome, durationMs: Date.now() - t0, detail: { cases, server: readServer().filter(l => /srvcancel|sent request|sent cancelled|response id|handler done|cancelled/.test(l)) } };
    } finally {
        process.off('unhandledRejection', onNoise);
        process.off('uncaughtException', onNoise);
    }
}

// logging scenario. Spec 2025-11-25 server/utilities/logging: a server that sends notifications/message MUST declare
// `logging`; the client MAY send logging/setLevel; messages carry level (RFC 5424), optional logger, any JSON data.
// Lifecycle: both sides only use negotiated capabilities, so no setLevel to a server without `logging` (-32601 if it
// is sent anyway). 2026-07-28 (logging deprecated, SEP-2577): no setLevel; a request opts in with
// io.modelcontextprotocol/logLevel in _meta and the server MUST NOT log for a request without it.
// Cases: (a) one message per level during a call: which reach the client's callback, level/logger/data intact;
// (d) a ~1 MB structured message; (b) level warning through the client's API (runtime setLevel, or the adapter's
// config option via SEAMS_LOG_LEVEL on a second client): what the server got, and only warning+ arrive;
// (c) loggingnone: a server without the capability: does the client send setLevel anyway, and survive -32601.
const LEVELS = ['debug', 'info', 'notice', 'warning', 'error', 'critical', 'alert', 'emergency'];
// ressub scenarios, spec 2025-11-25 server/resources#subscriptions and 2026-07-28 basic/patterns/subscriptions.
// (a) subscribe, updated reaches the client's callback, re-read gives the new value; (d) resources/updated for a URI
// never subscribed to (and on 2026-07-28 stdio, lab://counter tagged with an unknown subscriptionId): the client keeps
// working; (b) unsubscribe: quiet on the client and nothing more on the wire; (e) era: 2026-07-28 uses
// subscriptions/listen with resourceSubscriptions and ends it with notifications/cancelled, never resources/subscribe.
// noSub (c): the server has no resources.subscribe; a 2025-era client MUST NOT send resources/subscribe (lifecycle:
// only negotiated capabilities); on 2026-07-28 the ack drops resourceSubscriptions and the client SHOULD notice.
async function runResSub(client: Client, base: Omit<Result, 'outcome' | 'durationMs' | 'detail'>, eventLog: string, noSub: boolean): Promise<Result> {
    const URI = 'lab://counter';
    const readServer = () => (existsSync(eventLog) ? readFileSync(eventLog, 'utf8').trim().split('\n') : []);
    const wait = (ms: number) => new Promise(res => setTimeout(res, ms));
    const short = (r: Settled) => (r.state === 'rejected' ? `fails: ${r.error.slice(0, 70)}` : r.state);
    const ex = client.extra ?? {};
    const events = client.events ?? [];
    const updates = (uri = URI) => events.filter(e => e.kind === 'updated' && e.uri === uri).length;
    const counterOf = (r: Settled | undefined) => Number(/counter=(\d+)/.exec(JSON.stringify(r?.state === 'resolved' ? r.value : ''))?.[1]);
    const bump = (times: number) => settle(client.call('bump_counter', { times }), 20_000);
    const works = async () => {
        const r = await settle(client.call('weather', { city: 'Oslo' }), 15_000);
        return r.state === 'resolved' && errorShape(r.value) === 'success';
    };
    const era = () => {
        const s = readServer();
        return /version=(\S+)/.exec(s.find(l => l.startsWith('initialized')) ?? '')?.[1] ?? (s.some(l => /server\/discover|subscriptions\/listen/.test(l)) ? '2026-07-28' : 'unknown');
    };
    const sentUpdates = (from: number) => readServer().slice(from).filter(l => l.startsWith('sent updated') && l.includes(`"${URI}"`)).length;
    const wire = () => {
        const s = readServer();
        const listen = s.filter(l => / subscriptions\/listen /.test(l));
        return { subscribe: s.some(l => / resources\/subscribe /.test(l)), listenRS: listen.filter(l => /resourceSubscriptions/.test(l)), listenIds: listen.filter(l => /resourceSubscriptions/.test(l)).map(l => / id=(\S+)/.exec(l)?.[1]) };
    };
    const noise: string[] = [];
    const onNoise = (e: unknown) => noise.push(String(e instanceof Error ? e.message : e).slice(0, 200));
    process.on('unhandledRejection', onNoise);
    process.on('uncaughtException', onNoise);
    try {
        await bump(0); // the client is connected (langchain subscribes at connect) and the era is known
        if (!ex['resources.subscribe']) return { ...base, outcome: `no subscription API; era ${era()}`, durationMs: 0, detail: { server: readServer() } };
        const sub = await settle(ex['resources.subscribe'](URI), 15_000);
        await wait(500);
        if (noSub) {
            const b = await bump(2);
            await wait(700);
            const w = wire();
            const onWire = w.subscribe ? 'SENT resources/subscribe' : w.listenRS.length ? 'listen asks resourceSubscriptions' : 'nothing sent';
            const ok = await works();
            const outcome = `era ${era()}; ${onWire}; API ${short(sub)}; updates ${updates()}${ok ? '' : '; client broken after'}${noise.length ? `; unhandled: ${noise[0].slice(0, 60)}` : ''}`;
            return { ...base, outcome, durationMs: b.durationMs, detail: { sub, wire: w, events, noise, server: readServer() } };
        }
        // (a)
        const b3 = await bump(3);
        await wait(700);
        const got = updates();
        const reread = ex['resources.read'] ? await settle(ex['resources.read'](URI), 15_000) : undefined;
        const reRead = !reread ? 'no read API' : reread.state !== 'resolved' ? `re-read ${short(reread)}` : counterOf(reread) === counterOf(b3) ? 're-read ok' : `re-read stale (${counterOf(reread)} vs ${counterOf(b3)})`;
        // (d)
        const [n0, c0] = [noise.length, updates()];
        const stray = await settle(client.call('stray_updated', {}), 15_000);
        await wait(700);
        const strayLine = readServer().find(l => l.startsWith('stray_updated')) ?? '';
        const never = updates('lab://never');
        const unknownId = /counter sub=/.test(strayLine) ? (updates() > c0 ? 'unknown subscriptionId DELIVERED' : 'unknown subscriptionId dropped') : '';
        // Still working: a real update after the stray ones reaches the callback, and a tool call succeeds.
        const c1 = updates();
        const b1 = await bump(1);
        await wait(700);
        const alive = b1.state === 'resolved' && (sub.state !== 'resolved' || updates() > c1) && (await works());
        const strayText = [`stray: ${stray.state !== 'resolved' ? short(stray) : alive ? 'survives' : 'BROKEN after'}`, never ? `never->callback ${never}` : 'never ignored', unknownId, noise.length > n0 ? `unhandled: ${noise[n0].slice(0, 60)}` : ''].filter(Boolean).join(', ');
        // (b)
        let unsubText = 'no unsubscribe API';
        let unsub: Settled | undefined;
        const mark = readServer().length;
        if (ex['resources.unsubscribe']) {
            unsub = await settle(ex['resources.unsubscribe'](URI), 15_000);
            await wait(300);
            const n = updates();
            await bump(2);
            await wait(700);
            const after = updates() - n;
            const onWire = sentUpdates(mark);
            unsubText = unsub.state !== 'resolved' ? `unsubscribe ${short(unsub)}` : `${after ? `${after} updates after unsubscribe` : 'quiet after unsubscribe'}${onWire ? ` (server sent ${onWire})` : ''}`;
        }
        // (e)
        const w = wire();
        const e = era();
        const cancelled = w.listenIds.some(id => readServer().some(l => new RegExp(`recv pid=\\S+ cancelled requestId=${id!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} `).test(l)));
        const eraText = e !== '2026-07-28' ? `era ${e}${w.listenRS.length ? ' (listen on a legacy connection)' : ''}` : `era 2026-07-28: ${w.subscribe ? 'SENT resources/subscribe' : w.listenRS.length ? 'listen' : 'no listen'}${unsub?.state === 'resolved' ? (cancelled ? ', listen cancelled' : ', listen NOT cancelled') : ''}`;
        const outcome = `${sub.state === 'resolved' ? '' : `subscribe ${short(sub)}; `}updates ${got}/3; ${reRead}; ${strayText}; ${unsubText}; ${eraText}`;
        return { ...base, outcome, durationMs: b3.durationMs, detail: { sub, b3, reread, stray, strayLine, unsub, wire: w, events, noise, server: readServer() } };
    } finally {
        process.off('unhandledRejection', onNoise);
        process.off('uncaughtException', onNoise);
    }
}

async function runLogging(client: Client, base: Omit<Result, 'outcome' | 'durationMs' | 'detail'>, eventLog: string, serverLogs: boolean, remake: (env: Record<string, string>) => Promise<Client>): Promise<Result> {
    const readServer = () => (existsSync(eventLog) ? readFileSync(eventLog, 'utf8').trim().split('\n') : []);
    const wait = (ms: number) => new Promise(res => setTimeout(res, ms));
    const canon = (v: unknown): string => (Array.isArray(v) ? `[${v.map(canon).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`).join(',')}}` : JSON.stringify(v));
    const ask = async (c: string, tag: string, cl = client) => {
        const r = await settle(cl.call('log_case', { case: c, tag }), 30_000);
        await wait(700);
        const t = (r.state === 'resolved' ? JSON.stringify(r.value) : r.state === 'rejected' ? r.error : '').replace(/\\+"/g, '"');
        const era = /log era=(\S+)/.exec(t)?.[1];
        const threshold = /threshold=(\S+)/.exec(t)?.[1];
        const sentText = /sent=([\w,]+)/.exec(t)?.[1];
        const sent = sentText && sentText !== 'none' ? sentText.split(',') : [];
        const ok = r.state === 'resolved' && !!era;
        return { r, era, threshold, sent, ok, label: r.state === 'pending' ? 'call hangs' : ok ? 'ok' : `call: ${describe(r)} ${t.slice(0, 100)}` };
    };
    const logsOf = (cl: Client, tag: string) => (cl.events ?? []).filter(e => e.kind === 'log' && (e.data as { tag?: string } | undefined)?.tag === tag);
    // (a): what reached the callback against what the server sent, and whether each message kept its fields.
    const judge = (a: Awaited<ReturnType<typeof ask>>, cl: Client, tag: string) => {
        if (!a.ok) return a.label;
        const got = logsOf(cl, tag);
        if (!a.sent.length) return `server sent none (threshold ${a.threshold})${got.length ? `, yet ${got.length} arrived` : ''}`;
        const levels = got.map(e => e.level);
        const missing = a.sent.filter(l => !levels.includes(l));
        const extra = levels.filter(l => !a.sent.includes(l!));
        const bad = got.flatMap(e => {
            const d = e.data as { level?: string; seq?: number };
            return [e.level !== d?.level && `level ${e.level} for ${d?.level}`, e.logger !== `seams.${tag}` && `logger ${JSON.stringify(e.logger)}`, canon(e.data) !== canon({ seq: d?.seq, level: d?.level, tag, nested: { k: [1, { x: 'y' }], unicode: 'žluť 日本', none: null } }) && `data ${canon(e.data).slice(0, 80)}`].filter(Boolean) as string[];
        });
        const parts = [`${got.length}/${a.sent.length} reach callback`, missing.length && `missing ${missing.join(',')}`, extra.length && `unexpected ${extra.join(',')}`, bad.length && [...new Set(bad)].slice(0, 3).join(', ')].filter(Boolean);
        return parts.join(', ');
    };
    const t0 = Date.now();
    const cases: Record<string, string> = {};
    const ex = client.extra ?? {};
    const hasEvents = !!ex['logging.events'];
    const hasSet = !!ex['logging.setLevel'];
    const setLevelLines = () => readServer().filter(l => /logging\/setLevel/.test(l));
    const a = await ask('levels', 'a');
    const era = a.era ?? 'unknown';
    const auto = setLevelLines();
    const parts = [`era ${era}`];
    if (!hasEvents && !hasSet) parts.push('no logging API');
    if (auto.length) parts.push(`setLevel sent on its own (${auto.map(l => /level=(\S+)/.exec(l)?.[1]).join(',')})`);
    const detail: Record<string, unknown> = { a };
    if (!serverLogs) {
        // (c) The server has no logging capability.
        let api = 'no setLevel API';
        const mark = readServer().length;
        if (hasSet) {
            const s = await settle(ex['logging.setLevel']!('warning'), 15_000);
            const onWire = readServer().slice(mark).some(l => /logging\/setLevel/.test(l));
            api = `API ${s.state === 'pending' ? 'hangs' : s.state === 'rejected' ? `rejects (${s.error.replace(/\s+/g, ' ').slice(0, 70)})` : 'resolves'}, ${onWire ? 'sent to server' : 'not sent'}`;
            detail.set = s;
        } else if (ex['logging.config']) {
            const c2 = await settle(remake({ SEAMS_LOG_LEVEL: 'warning' }), 30_000);
            if (c2.state === 'resolved') {
                const cl = c2.value as Client;
                const w = await settle(cl.call('weather', { city: 'Oslo' }), 15_000);
                const onWire = readServer().slice(mark).some(l => /logging\/setLevel/.test(l));
                api = `config level: ${onWire ? 'setLevel sent to server' : 'not sent'}, client ${w.state === 'resolved' && errorShape(w.value) === 'success' ? 'works' : describe(w)}`;
                await settle(cl.close(), 15_000);
            } else api = `config level: client fails to start (${c2.state === 'rejected' ? c2.error.slice(0, 80) : 'hangs'})`;
        }
        const after = await settle(client.call('weather', { city: 'Oslo' }), 15_000);
        parts.push(`no-capability server: ${api}; after: ${after.state === 'resolved' && errorShape(after.value) === 'success' ? 'healthy' : describe(after)}`);
        return { ...base, outcome: parts.join('; '), durationMs: Date.now() - t0, detail: { ...detail, after, server: readServer().filter(l => /log_case|logging\/|initialized/.test(l)) } };
    }
    if (!hasEvents && !hasSet) return { ...base, outcome: parts.join('; '), durationMs: Date.now() - t0, detail: { ...detail, server: readServer().filter(l => /log_case|logging\//.test(l)) } };
    cases.levels = hasEvents ? judge(a, client, 'a') : `no callback (server sent ${a.sent.join(',') || 'none'})`;
    // (d) one big structured message.
    const d = await ask('huge', 'd');
    const big = logsOf(client, 'd')[0]?.data as { blob?: string; list?: unknown[]; deep?: unknown } | undefined;
    const depth = (v: unknown): number => (v && typeof v === 'object' && 'd' in v ? 1 + depth((v as { d: unknown }).d) : 0);
    cases.huge = !d.ok ? d.label : !hasEvents ? 'call ok' : !d.sent.length ? 'server sent none' : !big ? 'call ok, message lost' : big.blob?.length === 1_000_000 && big.list?.length === 2000 && depth(big.deep) === 40 ? 'ok' : `changed (blob ${big.blob?.length}, list ${big.list?.length}, depth ${depth(big.deep)})`;
    // (b) warning through the client's API.
    const mark = readServer().length;
    let cl = client;
    let how = '';
    const viaConfig = async () => {
        const c2 = await settle(remake({ SEAMS_LOG_LEVEL: 'warning' }), 30_000);
        if (c2.state === 'resolved') return ((cl = c2.value as Client), 'config option');
        return `config option: client fails (${c2.state === 'rejected' ? c2.error.slice(0, 80) : 'hangs'})`;
    };
    if (hasSet) {
        const s = await settle(ex['logging.setLevel']!('warning'), 15_000);
        how = s.state === 'resolved' ? 'setLevel' : `setLevel ${s.state === 'pending' ? 'hangs' : `rejects (${s.error.replace(/\s+/g, ' ').slice(0, 80)})`}`;
        // A client whose setLevel is legacy-only may take the level as a config option on 2026-07-28.
        if (s.state !== 'resolved' && ex['logging.config']) how += `, then ${await viaConfig()}`;
        detail.set = s;
    } else how = ex['logging.config'] ? await viaConfig() : 'no level API';
    const b = await ask('levels', 'b', cl);
    {
        const wire = readServer().slice(mark).filter(l => /logging\/setLevel/.test(l)).map(l => /level=(\S+)/.exec(l)?.[1]);
        const want = LEVELS.slice(LEVELS.indexOf('warning'));
        const serverSide = b.era === '2026-07-28' ? `_meta logLevel ${b.threshold}` : wire.length ? `setLevel ${wire.join(',')} on the wire` : `no setLevel on the wire (threshold ${b.threshold})`;
        const filtered = !b.sent.length ? 'server sent none' : b.sent.join(',') === want.join(',') ? 'server sent warning+' : `server sent ${b.sent.join(',')}`;
        cases.setLevel = `${how}: ${serverSide}; ${filtered}; ${hasEvents ? judge(b, cl, 'b') : 'no callback'}`;
        detail.b = b;
    }
    if (cl !== client) await settle(cl.close(), 15_000);
    const outcome = parts.concat(Object.entries(cases).map(([k, v]) => `${k}: ${v}`)).join('; ');
    return { ...base, outcome, durationMs: Date.now() - t0, detail: { ...detail, d: { ...d, got: big ? { blob: big.blob?.length, list: big.list?.length } : null }, server: readServer().filter(l => /log_case|logging\/|initialized/.test(l)) } };
}

// resblob/promptget: every byte string a value carries, however the client shaped it.
const blobs = (v: unknown, out: Buffer[] = [], depth = 0): Buffer[] => {
    if (depth > 12 || v == null) return out;
    if (typeof v === 'string') {
        const data = /^data:[^,]*;base64,(.*)$/s.exec(v)?.[1];
        if (data) out.push(Buffer.from(data, 'base64'));
        else if (v.length >= 64 && /^[A-Za-z0-9+/_=-]+$/.test(v)) out.push(Buffer.from(v, 'base64'));
        else if (v.length >= 64) for (const w of v.split(/[^A-Za-z0-9+/=]/)) if (w.length >= 64) out.push(Object.assign(Buffer.from(w, 'base64'), { inText: true })); // base64 inside a text dump (a matchAll overflows the stack on MBs)
    } else if (v instanceof Uint8Array) out.push(Buffer.from(v));
    else if (typeof v === 'object') {
        const o = v as Record<string, unknown>;
        if (typeof o.$bytes === 'string') out.push(Buffer.from(o.$bytes, 'base64'));
        else if (Array.isArray(v) && v.length >= 64 && v.every(x => typeof x === 'number')) out.push(Buffer.from(v as number[]));
        else for (const x of Object.values(o)) blobs(x, out, depth + 1);
    }
    return out;
};
// Detail without multi-MB strings.
const preview = (v: unknown): unknown => JSON.parse(JSON.stringify(v ?? null, (_k, x) => (typeof x === 'string' && x.length > 200 ? `${x.slice(0, 60)}...<${x.length} chars>` : x instanceof Uint8Array || (x?.type === 'Buffer' && Array.isArray(x.data)) ? `<${x.length ?? x.data.length} bytes>` : x)));
const flat = (v: unknown) => {
    try {
        return JSON.stringify(v, (_k, x) => (x instanceof Uint8Array ? '<bytes>' : x)) ?? '';
    } catch {
        return String(v);
    }
};
// completion scenario. Spec 2025-11-25 server/utilities/completion (same in 2026-07-28): completion/complete with a
// ref/prompt or ref/resource ref, the argument being typed and context.arguments with ones already chosen; the
// result has at most 100 values, optional total and hasMore. Cases: (e) prompt argument and resource template
// argument; (f) 100 of 250 (total, hasMore reach the caller) and a server that breaks the maximum with 150;
// (g) a dependent argument with context.arguments.
// resblob scenario (SEAMS_RESBLOB=1), spec 2025-11-25 server/resources: contents are text or blob (base64), mimeType
// optional, one read may return several contents; templates per RFC 6570; 2026-07-28: a miss answers -32602 with
// data.uri, clients SHOULD also accept -32002. Every read goes through the client's own read API (Client.extra), so for
// agent-facing adapters (goose, LlamaIndex, mcp-use, Genkit) the value is what the model gets. A blob counts as intact
// when some byte string in that value (base64, data URL, {"$bytes"}, Uint8Array) has the sha256 the server logged.
// (a) PNG 49 KB, (b) 4 KB blob without mimeType, (c) text + blob in one read, (d) 5 MB blob, (e) lab://items/{id}
// listed and read with id "a b/c?#%" expanded per RFC 6570 (the URI must reach the server unchanged), (f) misses:
// lab://missing (-32602 + data.uri) and lab://missing_old (-32002), then a tool call still works.
async function runResBlob(client: Client, base: Omit<Result, 'outcome' | 'durationMs' | 'detail'>, eventLog: string, capMs: number): Promise<Result> {
    const { createHash } = await import('node:crypto');
    const ex = client.extra ?? {};
    const read = ex['resources.read'];
    const readServer = () => (existsSync(eventLog) ? readFileSync(eventLog, 'utf8').trim().split('\n') : []);
    if (!read) return { ...base, outcome: 'no resources API', durationMs: 0, detail: null };
    const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex').slice(0, 16);
    const served = (uri: string) => {
        const l = readServer().filter(x => x.startsWith(`resblob read ${uri} `)).pop() ?? '';
        return { sha: /sha=(\w+)/.exec(l)?.[1], bytes: Number(/bytes=(\d+)/.exec(l)?.[1]) };
    };
    const short = (r: Settled) => (r.state === 'rejected' ? `fails: ${r.error.replace(/\s+/g, ' ').slice(0, 90)}` : r.state);
    const detail: Record<string, unknown> = {};
    // One blob read: intact, altered (what length came back), or missing (and what came instead).
    const blobCase = async (label: string, uri: string, timeout = 30_000) => {
        const r = await settle(read(uri), Math.min(capMs, timeout));
        detail[label] = r.state === 'resolved' ? { ...r, value: preview(r.value) } : r;
        if (r.state !== 'resolved') return { r, text: short(r) };
        const want = served(uri);
        const got = blobs(r.value);
        const s = flat(r.value);
        const mime = /"mime_?[tT]ype"\s*:\s*"([^"]*)"|"contentType"\s*:\s*"([^"]*)"|data:([^;,]*);base64/.exec(s)?.slice(1).find(x => x !== undefined);
        const hits = got.filter(b => sha(b) === want.sha);
        const hit = hits.length > 0;
        // inText: found only as base64 inside a longer text (a repr or str() of the result), not as its own value.
        const text = hit ? (hits.every(b => (b as { inText?: boolean }).inText) ? 'intact, as base64 inside text' : 'intact') : got.length ? `altered (${got.map(b => b.length).sort((a, b) => b - a)[0]} of ${want.bytes} bytes)` : `blob missing (${s.replace(/\s+/g, ' ').slice(0, 70)})`;
        return { r, text: `${text}${mime !== undefined && label !== 'multi' ? ` mime=${mime || '""'}` : ''}${label === 'large' ? ` in ${r.durationMs} ms` : ''}`, hit, s };
    };
    const a = await blobCase('png', 'lab://png');
    const b = await blobCase('nomime', 'lab://nomime');
    const c = await blobCase('multi', 'lab://multi');
    const cText = c.r.state !== 'resolved' ? c.text : `text ${/multi text part/.test(c.s!) ? 'kept' : 'LOST'}, blob ${c.text}`;
    const d = await blobCase('large', 'lab://large', 60_000);
    // (e)
    const ID = 'a b/c?#%';
    const EXP = `lab://items/${encodeURIComponent(ID)}`; // RFC 6570 simple expansion: lab://items/a%20b%2Fc%3F%23%25
    let listed = '';
    if (ex['resources.templates']) {
        const t = await settle(ex['resources.templates'](), 15_000);
        listed = t.state !== 'resolved' ? `templates ${short(t)}; ` : /lab:\/\/items\/\{id\}/.test(flat(t.value)) ? '' : 'template NOT listed; ';
    }
    const mark = readServer().length;
    const e = await settle(read(EXP), Math.min(capMs, 15_000));
    detail.template = e.state === 'resolved' ? { ...e, value: preview(e.value) } : e;
    const window = readServer().slice(mark);
    const raw = window.map(l => /^resblob read template raw=(.*) id=/.exec(l)?.[1]).find(Boolean);
    // A client that binds the template to some other URI reads that one instead.
    const other = !raw && window.map(l => /^resblob read (?:miss )?(lab:\/\/\S+)/.exec(l)?.[1]).find(Boolean);
    const eText = other ? `read WRONG resource ${other} (${short(e)})` : e.state !== 'resolved' ? short(e) : !raw ? 'no read reached the server' : JSON.parse(raw) !== EXP ? `URI CHANGED to ${raw}` : new RegExp(`id=${ID.replace(/[?]/g, '\\?')}`).test(flat(e.value)) ? 'ok' : `URI kept, result: ${flat(e.value).slice(0, 60)}`;
    // (f)
    const miss = async (uri: string) => {
        const r = await settle(read(uri), Math.min(capMs, 15_000));
        detail[uri] = r.state === 'resolved' ? { ...r, value: preview(r.value) } : r;
        if (r.state === 'rejected') return `rejects (${r.error.replace(/\s+/g, ' ').slice(0, 70)})`;
        if (r.state === 'pending') return 'HANGS';
        const s = flat(r.value);
        return /not found|fail|-3200[2]|-32602|error/i.test(s) ? `error as value (${s.replace(/\s+/g, ' ').slice(0, 70)})` : `SILENT (${s.slice(0, 60)})`;
    };
    const f1 = await miss('lab://missing');
    const f2 = await miss('lab://missing_old');
    const after = await settle(client.call('weather', { city: 'Oslo' }), 15_000);
    const alive = after.state === 'resolved' && errorShape(after.value) === 'success';
    const outcome = `png: ${a.text}; nomime: ${b.text}; multi: ${cText}; 5MB: ${d.text}; template: ${listed}${eText}; missing: ${f1}; missing_old: ${f2}${alive ? '' : `; next call: ${describe(after)}`}`;
    return { ...base, outcome, durationMs: [a, b, c, d].reduce((n, x) => n + x.r.durationMs, 0), detail: { ...detail, rawTemplateUri: raw, server: readServer().filter(l => l.startsWith('resblob')) } };
}

// futureblock scenario (MCP spec #3624, SEP draft): how a client handles a content block of unknown type.
// (a) future_block_only: only {type: x_future_block}; (b) future_block: text "known text" + unknown block (text fallback);
// (c) prompts/get pg_future: a text message + a message with the unknown block, pg_future_only: the unknown block alone.
// Verdict per case: rejects (throws) / rejects (error to model) / drops block / passes block / hangs; plus whether the
// fallback text "known text" reaches the caller (for agent adapters, the value is what the model gets).
function futureVerdict(r: Settled, wantText: boolean): string {
    if (r.state === 'pending') return 'hangs';
    if (r.state === 'rejected') {
        const e = r.error.replace(/\s+/g, ' ');
        return /invalid_union|Invalid (tools\/call|prompts\/get) result|Invalid result for|x_future_block|validation/i.test(e) ? 'rejects (throws)' : `fails (${e.slice(0, 60)})`;
    }
    const text = JSON.stringify(r.value);
    const known = text.includes('known text');
    const block = text.includes('x_future_block');
    const errorish = /invalid_union|Invalid (tools\/call|prompts\/get) result|Invalid result for|validation error/i.test(text) || (!known && !block && /"(status|isError)":\s*("error"|true)/.test(text));
    const how = errorish ? 'rejects (error to model)' : block ? 'passes block' : wantText || known ? 'drops block' : `empty (${text.slice(0, 50)})`;
    return wantText ? `${how}, fallback ${known ? 'seen' : 'lost'}` : how;
}
async function runFutureBlock(client: Client, base: Omit<Result, 'outcome' | 'durationMs' | 'detail'>, capMs: number): Promise<Result> {
    const detail: Record<string, Settled> = {};
    let ms = 0;
    const run = async (label: string, p: () => Promise<unknown>) => {
        const r = await settle(p(), Math.min(capMs, 30_000));
        ms += r.durationMs;
        detail[label] = r;
        return r;
    };
    const a = futureVerdict(await run('a', () => client.call('future_block_only', {})), false);
    const b = futureVerdict(await run('b', () => client.call('future_block', {})), true);
    const get = client.extra?.['prompts.get'];
    const c = get
        ? `${futureVerdict(await run('c', () => get(JSON.stringify({ name: 'pg_future', arguments: {} }))), true)}; c-only: ${futureVerdict(await run('c_only', () => get(JSON.stringify({ name: 'pg_future_only', arguments: {} }))), false)}`
        : 'no prompts API';
    return { ...base, outcome: `a: ${a}; b: ${b}; c: ${c}`, durationMs: ms, detail };
}

// promptget scenario (SEAMS_PROMPTGET=1), spec 2025-11-25 server/prompts: prompts/get takes a name and string
// arguments; messages carry role user|assistant and one content block each (text, image, audio, embedded resource with
// text or blob, resource_link); an unknown name or a missing required argument is -32602. Every get goes through the
// client's own prompts API (Client.extra), so for agent-facing adapters (Genkit, Gemini CLI, Semantic Kernel, mcp-use)
// the value is what the agent gets. Blobs count as intact as in resblob (sha256 the server logged).
// (a) pg_args with req (unicode, quotes, newline), opt "" and big (64 KB) reach the server unchanged; (b) pg_args
// without req; (c) pg_roles: user/assistant/user/assistant kept in order with roles; (d) pg_image: PNG image + audio;
// (e) pg_resource: embedded text and embedded blob; (f) pg_link: resource_link uri; (g) unknown name pg_nope.
async function runPromptGet(client: Client, base: Omit<Result, 'outcome' | 'durationMs' | 'detail'>, eventLog: string, capMs: number): Promise<Result> {
    const { createHash } = await import('node:crypto');
    const get = client.extra?.['prompts.get'];
    if (!get) return { ...base, outcome: 'no prompts API', durationMs: 0, detail: null };
    const readServer = () => (existsSync(eventLog) ? readFileSync(eventLog, 'utf8').trim().split('\n') : []);
    const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex').slice(0, 16);
    const detail: Record<string, unknown> = {};
    let ms = 0;
    const call = async (label: string, name: string, args: Record<string, string> = {}) => {
        const r = await settle(get(JSON.stringify({ name, arguments: args })), Math.min(capMs, 30_000));
        ms += r.durationMs;
        detail[label] = r.state === 'resolved' ? { ...r, value: preview(r.value) } : r;
        return r;
    };
    const fails = (r: Settled) => (r.state === 'rejected' ? `fails: ${r.error.replace(/\s+/g, ' ').slice(0, 90)}` : 'HANGS');
    // (a)
    const ARGS = { req: 'Zoë 東京 🚀 "q" \\ a\nb', opt: '', big: '0123456789abcdef'.repeat(4096) };
    const a = await call('args', 'pg_args', ARGS);
    const gotArgs = (() => {
        const l = readServer().filter(x => x.startsWith('promptget get pg_args ')).pop();
        return l ? (JSON.parse(l.slice(l.indexOf('args=') + 5)) as Record<string, string> | null) : undefined;
    })();
    const aText =
        a.state !== 'resolved'
            ? fails(a)
            : !gotArgs
              ? 'no get reached the server'
              : (Object.entries(ARGS).map(([k, v]) => (gotArgs[k] === v ? '' : !(k in gotArgs) ? `${k} DROPPED` : `${k} CHANGED (${JSON.stringify(gotArgs[k]).slice(0, 30)})`)).filter(Boolean).join(', ') || 'intact') +
                (flat(a.value).includes('args=') ? '' : ', echo text LOST');
    // (b), (g): the server's -32602, as the caller sees it.
    const miss = async (label: string, name: string, args: Record<string, string>) => {
        const mark = readServer().length;
        const r = await call(label, name, args);
        const reached = readServer().slice(mark).some(l => l.startsWith(`promptget get ${name} `));
        const where = reached ? '' : ' (client-side, no get sent)';
        if (r.state === 'rejected') return `rejects${where}: ${r.error.replace(/\s+/g, ' ').slice(0, 80)}`;
        if (r.state === 'pending') return 'HANGS';
        const s = flat(r.value);
        return /-32602|missing|unknown|not found|error|invalid/i.test(s) ? `error as value${where} (${s.replace(/\s+/g, ' ').slice(0, 70)})` : `SILENT (${s.slice(0, 60)})`;
    };
    const b = await miss('missing_arg', 'pg_args', { opt: 'x' });
    // (c) every object with a string role, and the turn texts under it.
    const c = await call('roles', 'pg_roles');
    let cText = fails(c);
    if (c.state === 'resolved') {
        const seen: { role: string; turn: string }[] = [];
        const walk = (v: unknown, role?: string, depth = 0) => {
            if (depth > 12 || v == null) return;
            if (typeof v === 'string') {
                for (const m of v.matchAll(/turn (user|assistant):(one|two|three|four)/g)) seen.push({ role: role ?? '', turn: m[0] });
                return;
            }
            if (typeof v !== 'object') return;
            const o = v as Record<string, unknown>;
            const r = typeof o.role === 'string' ? o.role : typeof (o.role as { value?: unknown })?.value === 'string' ? (o.role as { value: string }).value : role;
            for (const [k, x] of Object.entries(o)) if (k !== 'role') walk(x, r, depth + 1);
        };
        walk(c.value);
        // One entry per turn (a client may keep both messages and a flat text view): the one with a role, if any.
        const turns = [...new Set(seen.map(x => x.turn))].map(t => seen.find(x => x.turn === t && x.role) ?? seen.find(x => x.turn === t)!);
        const want = ['turn user:one', 'turn assistant:two', 'turn user:three', 'turn assistant:four'];
        const norm = (r: string) => (/^(assistant|model|ai)$/i.test(r) ? 'assistant' : /^(user|human)$/i.test(r) ? 'user' : r || 'none');
        const order = turns.map(t => t.turn).join() === want.join() ? 'in order' : `ORDER ${turns.map(t => t.turn.split(':')[1]).join(',') || 'none found'}`;
        const roles = turns.filter(t => norm(t.role) !== t.turn.split(' ')[1].split(':')[0]);
        cText = `${order}, ${!roles.length ? 'roles kept' : turns.every(t => !t.role) ? 'NO ROLES (flattened)' : `ROLES WRONG (${roles.map(t => `${t.turn.split(':')[1]}=${t.role || 'none'}`).join(',')})`}`;
    }
    // (d), (e): blobs by the sha the server logged for this label.
    const blobState = (v: unknown, label: string) => {
        const want = readServer().filter(l => l.startsWith(`promptget blob ${label} `)).pop();
        const w = { sha: /sha=(\w+)/.exec(want ?? '')?.[1], bytes: Number(/bytes=(\d+)/.exec(want ?? '')?.[1]) };
        // Leave out the prompt's other blobs (the image is not an altered audio).
        const others = readServer().filter(l => l.startsWith('promptget blob ') && !l.startsWith(`promptget blob ${label} `)).map(l => /sha=(\w+)/.exec(l)?.[1]);
        const got = blobs(v).filter(x => !others.includes(sha(x)));
        const hits = got.filter(x => sha(x) === w.sha);
        return hits.length ? (hits.every(x => (x as { inText?: boolean }).inText) ? 'intact, as base64 inside text' : 'intact') : got.length ? `altered (${got.map(x => x.length).sort((p, q) => q - p)[0]} of ${w.bytes} bytes)` : 'MISSING';
    };
    const d = await call('image', 'pg_image');
    const dText = d.state !== 'resolved' ? fails(d) : `image ${blobState(d.value, 'image')}, audio ${blobState(d.value, 'audio')}`;
    const e = await call('resource', 'pg_resource');
    const eText = e.state !== 'resolved' ? fails(e) : `text ${flat(e.value).includes('embedded text part') ? 'kept' : 'LOST'}, blob ${blobState(e.value, 'resource')}`;
    // (f)
    const f = await call('link', 'pg_link');
    const fText = f.state !== 'resolved' ? fails(f) : `${flat(f.value).includes('lab://pg/linked.txt') ? 'uri kept' : 'LINK LOST'}${flat(f.value).includes('see the linked file') ? '' : ', text LOST'}`;
    const g = await miss('unknown', 'pg_nope', {});
    const outcome = `args: ${aText}; missing req: ${b}; roles: ${cText}; image: ${dText}; resource: ${eText}; link: ${fText}; unknown: ${g}`;
    return { ...base, outcome, durationMs: ms, detail: { ...detail, serverArgs: gotArgs && { ...gotArgs, big: gotArgs.big && `<${gotArgs.big.length} chars>` }, server: readServer().filter(l => l.startsWith('promptget')).map(l => l.slice(0, 300)) } };
}

// toolmeta scenario (SEAMS_TOOLMETA=1), spec 2025-11-25 server/tools and 2026-07-28 (SEP-2106: any 2020-12 keyword,
// $ref resolution, structuredContent any JSON value). The server's tools/list carries only the tm_* tools below.
// Client.extra['tools.list'] is the tool list as the client holds it for the model (see the adapters); without it only
// the calls are checked. (a) inputSchema variants: the tool is listed, the schema the model gets keeps the feature, and a
// call with arguments valid for the original schema reaches the server unchanged; (b) names with '.', '-' and 128
// chars: listed (maybe renamed) and callable; (c) structuredContent that breaks outputSchema: validated or passed
// through (SHOULD validate); (d) structuredContent only / with a text duplicate / an array (2026-07-28 only): what
// the caller gets; (e) title, annotations.title, readOnlyHint: surfaced or not (informational).
const TM_LONG = `tm_${'L'.repeat(125)}`;
async function runToolMeta(client: Client, base: Omit<Result, 'outcome' | 'durationMs' | 'detail'>, eventLog: string, capMs: number): Promise<Result> {
    const readServer = () => (existsSync(eventLog) ? readFileSync(eventLog, 'utf8').trim().split('\n') : []);
    const detail: Record<string, unknown> = {};
    let ms = 0;
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
    // The client's list as [{key, def}]; a raw MCP list gives key = name.
    let listed: { key: string; def: unknown }[] | undefined;
    let listNote = 'no tools.list';
    const lister = client.extra?.['tools.list'];
    if (lister) {
        const r = await settle(lister(), Math.min(capMs, 30_000));
        const raw = r.state === 'resolved' ? ((r.value as { tools?: unknown[] })?.tools ?? r.value) : null;
        if (Array.isArray(raw)) {
            listed = raw.map((e: any) => (typeof e?.key === 'string' ? { key: e.key, def: e.def } : { key: String(e?.name ?? ''), def: e }));
            listNote = `${listed.filter(e => /^tm/i.test(e.key)).length}/15 listed`;
        } else listNote = r.state === 'rejected' ? `LIST FAILS: ${r.error.replace(/\s+/g, ' ').slice(0, 120)}` : r.state === 'pending' ? 'LIST HANGS' : 'list not an array';
        detail.list = listed ? listed.filter(e => /^tm/i.test(e.key)).map(e => ({ key: e.key, def: e.def })) : r;
    }
    // Clients rename: a prefix, '.' to '_', a hash suffix after truncation (goose, crewai: <name>_<8 hex>).
    const bare = (k: string) => norm(k.replace(/_[0-9a-f]{8}$/, ''));
    const entry = (name: string) =>
        listed?.find(e => e.key === name) ??
        listed?.find(e => norm(e.key) === norm(name) || bare(e.key) === norm(name)) ??
        listed?.find(e => norm(e.key).endsWith(norm(name)) || (bare(e.key).length >= 20 && norm(name).startsWith(bare(e.key))));
    const call = async (name: string, args: Record<string, unknown> = {}) => {
        const e = entry(name);
        const mark = readServer().length;
        const r = await settle(client.call(e?.key ?? name, args), Math.min(capMs, 30_000));
        ms += r.durationMs;
        const line = readServer().slice(mark).filter(l => l.startsWith(`toolmeta call ${name} `)).pop();
        const got = line ? JSON.parse(line.slice(line.indexOf('args=') + 5)) : undefined;
        detail[name.length > 40 ? 'tm_long' : name] = { key: e?.key, sent: args, got, ...(r.state === 'resolved' ? { ...r, value: plain(r.value) } : r) };
        return { r, got, e };
    };
    const short = (s: string) => s.replace(/\s+/g, ' ').slice(0, 90);
    const callState = ({ r, got }: Awaited<ReturnType<typeof call>>, args: Record<string, unknown>) => {
        if (r.state === 'pending') return 'call HANGS';
        if (r.state === 'rejected') return `call ${got === undefined ? 'REJECTED client-side' : 'fails'}: ${short(r.error)}`;
        if (got === undefined) return `call NOT SENT (${short(flat(r.value))})`;
        if (errorShape(r.value) !== 'success') return `call error result: ${short(flat(r.value))}`;
        const canon = (v: unknown): string => (v && typeof v === 'object' && !Array.isArray(v) ? `{${Object.keys(v).sort().map(k => `${k}:${canon((v as Record<string, unknown>)[k])}`)}}` : JSON.stringify(v));
        const same = canon(got) === canon(args);
        return same ? 'call ok' : `call ARGS CHANGED ${short(JSON.stringify(got))}`;
    };
    // (a) one feature check per schema, on the client's definition of that tool.
    const feature: Record<string, (s: string) => string> = {
        tm_bare: () => 'loaded',
        tm_noprops: () => 'loaded',
        tm_refs: s => (s.includes('"$ref"') && !s.includes('"Point"') ? 'DANGLING $ref' : /"x"/.test(s) && /"y"/.test(s) ? (s.includes('"$ref"') ? '$ref kept' : '$ref inlined') : 'point shape LOST'),
        tm_anyof: s => [/anyOf|oneOf|\["string","integer"\]|\["integer","string"\]/.test(s) ? '' : 'union LOST', s.includes('circle') && s.includes('square') ? '' : 'shape variants LOST'].filter(Boolean).join(', ') || 'unions kept',
        tm_addprops: s => (/"additionalProperties":\{"type":"string"\}/.test(s) ? 'map kept' : /additionalProperties/.test(s) ? 'additionalProperties changed' : 'map LOST'),
        tm_nullable: s => (/"null"|"nullable":true/.test(s) ? 'null kept' : 'null LOST'),
        tm_enum: s => `${s.includes('"slow"') ? 'enum kept' : 'enum LOST'}${/"default":3/.test(s) ? ', default kept' : ', default dropped'}`
    };
    const ARGS: Record<string, Record<string, unknown>> = { tm_bare: {}, tm_noprops: {}, tm_refs: { point: { x: 1, y: 2 } }, tm_anyof: { target: 42, shape: { kind: 'circle', r: 1.5 } }, tm_addprops: { tags: { a: 'x', b: 'y' } }, tm_nullable: { note: null }, tm_enum: { mode: 'slow' } };
    const schemas: string[] = [];
    for (const [name, args] of Object.entries(ARGS)) {
        const c = await call(name, args);
        const def = c.e && JSON.stringify(c.e.def ?? null);
        const schema = !listed ? '' : !c.e ? 'NOT LISTED' : feature[name](def!);
        schemas.push(`${name.slice(3)}: ${[schema, callState(c, args)].filter(Boolean).join(', ')}`);
    }
    // (b)
    const names = [];
    for (const name of ['tm.dot.name', 'tm-dash-name', TM_LONG]) {
        const c = await call(name);
        const label = name === TM_LONG ? '128' : name.includes('.') ? 'dot' : 'dash';
        const as = !listed ? '' : !c.e ? 'NOT LISTED' : c.e.key === name ? '' : `listed as ${c.e.key.length > 40 ? `<${c.e.key.length} chars>` : c.e.key}`;
        const model = c.e && /"name":"([^"]+)"/.exec(JSON.stringify(c.e.def ?? null))?.[1];
        const modelName = model && model !== name && model !== c.e?.key ? `model sees ${model.length > 40 ? `<${model.length} chars>` : model}` : '';
        names.push(`${label}: ${[as, modelName, callState(c, {})].filter(Boolean).join(', ')}`);
    }
    // (c), (d): what the caller gets. LangChain keeps structuredContent in the ToolMessage artifact, away from the model
    // (lc_kwargs repeats the message's fields).
    const view = (v: unknown) => {
        try {
            return JSON.stringify(v, (k, x) => (k === 'artifact' || k === 'lc_kwargs' ? undefined : x instanceof Uint8Array ? '<bytes>' : x)) ?? '';
        } catch {
            return String(v);
        }
    };
    const res = async (name: string) => {
        const c = await call(name);
        return { ...c, text: c.r.state === 'resolved' ? view(c.r.value) : '' };
    };
    const bad = await res('tm_badstruct');
    const cText =
        bad.r.state === 'rejected'
            ? `validates, rejects: ${short(bad.r.error)}`
            : bad.r.state === 'pending'
              ? 'HANGS'
              : errorShape(bad.r.value) !== 'success'
                ? `validates, error result: ${short(bad.text)}`
                : bad.text.includes('warm')
                  ? 'passed through unvalidated'
                  : `no data (${short(bad.text)})`;
    const count = (t: string, w: string) => t.split(w).length - 1;
    const only = await res('tm_structonly');
    const dText = only.r.state !== 'resolved' ? `fails: ${short(only.r.state === 'rejected' ? only.r.error : 'HANGS')}` : only.text.includes('Oslo') ? 'data reaches caller' : `DATA LOST (${short(only.text)})`;
    const dup = await res('tm_structdup');
    const dupText = dup.r.state !== 'resolved' ? `fails: ${short(dup.r.state === 'rejected' ? dup.r.error : 'HANGS')}` : `Lima x${count(dup.text, 'Lima')}`;
    // Era: a 2025 session logs "initialized ... version=", 2026-07-28 has no initialize.
    const init = readServer().filter(l => l.startsWith('initialized ')).pop();
    const era = init ? /version=(\S+)/.exec(init)?.[1] : readServer().some(l => l.includes('server/discover')) ? '2026-07-28' : '?';
    const arr = await res('tm_structarray');
    const arrText = arr.r.state === 'rejected' ? `fails${era === '2026-07-28' ? '' : ' (array is invalid before 2026-07-28)'}: ${short(arr.r.error)}` : arr.r.state === 'pending' ? 'HANGS' : arr.text.includes('green') ? 'data reaches caller' : `${era === '2026-07-28' ? 'DATA LOST' : 'error result (array is invalid before 2026-07-28)'} (${short(arr.text)})`;
    // (e)
    const ann = await call('tm_annotated');
    const adef = ann.e ? JSON.stringify(ann.e.def ?? null) : '';
    const surfaced = [adef.includes('TM Top Title') && 'title', adef.includes('TM Annotation Title') && 'annotations.title', adef.includes('readOnlyHint') && 'hints', adef.includes('data:image/png') && 'icons', adef.includes('lab.example/flag') && '_meta'].filter(Boolean);
    const eText = `${!listed ? '' : !ann.e ? 'NOT LISTED, ' : `def keeps ${surfaced.join('+') || 'none'}, `}${callState(ann, {})}`;
    const outcome = `era ${era}; ${listNote}; schemas: ${schemas.join('; ')}; names: ${names.join('; ')}; badstruct: ${cText}; structonly: ${dText}; structdup: ${dupText}; structarray: ${arrText}; annotated: ${eText}`;
    return { ...base, outcome, durationMs: ms, detail: { ...detail, server: readServer().filter(l => l.startsWith('toolmeta') || l.startsWith('initialized')).map(l => l.slice(0, 300)) } };
}

async function runCompletion(client: Client, base: Omit<Result, 'outcome' | 'durationMs' | 'detail'>, eventLog: string): Promise<Result> {
    const complete = client.extra?.complete;
    if (!complete) return { ...base, outcome: 'no completion API', durationMs: 0, detail: null };
    const readServer = () => (existsSync(eventLog) ? readFileSync(eventLog, 'utf8').trim().split('\n') : []);
    const find = (v: unknown): { values?: unknown[]; total?: number; hasMore?: boolean } | undefined => {
        if (!v || typeof v !== 'object') return undefined;
        if (Array.isArray((v as { values?: unknown }).values)) return v as never;
        for (const x of Object.values(v)) {
            const f = find(x);
            if (f) return f;
        }
        return undefined;
    };
    const prompt = { type: 'ref/prompt', name: 'seams_prompt' };
    const ask = async (ref: object, name: string, value: string, context?: Record<string, string>) => {
        const mark = readServer().length;
        const r = await settle(complete(JSON.stringify({ ref, argument: { name, value }, ...(context && { context: { arguments: context } }) })), 15_000);
        const got = r.state === 'resolved' ? find(r.value) : undefined;
        const server = readServer().slice(mark).find(l => l.startsWith('complete '));
        const label = r.state === 'pending' ? 'hangs' : r.state === 'rejected' ? `rejects (${r.error.replace(/\s+/g, ' ').slice(0, 80)})` : !got ? `no values (${JSON.stringify(r.value).slice(0, 80)})` : '';
        return { r, got, server, label };
    };
    const t0 = Date.now();
    const cases: Record<string, string> = {};
    const same = (a: unknown[] | undefined, b: string[]) => JSON.stringify(a) === JSON.stringify(b);
    const e1 = await ask(prompt, 'language', 'py');
    cases.prompt = e1.label || (same(e1.got!.values, ['python', 'pypy', 'pyspark']) ? 'ok' : `values ${JSON.stringify(e1.got!.values).slice(0, 80)}`);
    const e2 = await ask({ type: 'ref/resource', uri: 'lab://files/{name}' }, 'name', 're');
    cases.template = e2.label || (same(e2.got!.values, ['readme.md', 'report.csv']) ? 'ok' : `values ${JSON.stringify(e2.got!.values).slice(0, 80)}`);
    const f1 = await ask(prompt, 'item', '');
    cases.page = f1.label || [`${f1.got!.values!.length} values`, f1.got!.total === 250 ? 'total ok' : `total ${f1.got!.total}`, f1.got!.hasMore === true ? 'hasMore ok' : `hasMore ${f1.got!.hasMore}`].join(', ');
    const f2 = await ask(prompt, 'item', 'over');
    cases.over100 = f2.label || `${f2.got!.values!.length} values pass through`;
    const g = await ask(prompt, 'framework', 'f', { language: 'python' });
    const ctxSent = /context=(\{.*\})$/.exec(g.server ?? '')?.[1];
    cases.context = g.label || (same(g.got!.values, ['fastapi', 'flask']) ? 'ok' : ctxSent === 'null' || !ctxSent ? `context not sent (${JSON.stringify(g.got!.values)})` : `values ${JSON.stringify(g.got!.values).slice(0, 80)} (server got context ${ctxSent})`);
    const era = readServer().some(l => /^initialized /.test(l)) ? 'legacy' : readServer().some(l => /server\/discover/.test(l)) ? '2026-07-28' : 'unknown';
    const outcome = [`era ${era}`, ...Object.entries(cases).map(([k, v]) => `${k}: ${v}`)].join('; ');
    return { ...base, outcome, durationMs: Date.now() - t0, detail: { e1, e2, f1: { ...f1, r: undefined, n: f1.got?.values?.length, total: f1.got?.total, hasMore: f1.got?.hasMore }, f2: { ...f2, r: undefined, n: f2.got?.values?.length }, g, server: readServer().filter(l => /complete/.test(l)) } };
}

// Child processes of this runner (whole tree), to kill what a cell left behind.
const descendants = async () => {
    const { execFileSync } = await import('node:child_process');
    const rows = execFileSync('ps', ['-A', '-o', 'pid=,ppid=']).toString().trim().split('\n').map(l => l.trim().split(/\s+/).map(Number));
    const out: number[] = [];
    for (let i = 0, q = [process.pid]; i < q.length; i++) for (const [pid, ppid] of rows) if (ppid === q[i]) out.push(pid), q.push(pid);
    return out;
};

// Hard cap on a whole cell (adapter start, all calls, close): settle() caps single calls only. On timeout, and after
// every cell, kill the processes the cell started, so a stuck adapter or a leftover server can't stall the next cell.
export async function runScenario(clientName: string, scenario: string, capMs = 75_000): Promise<Result> {
    const before = new Set(await descendants());
    const cellMs = 4 * capMs;
    let timer: NodeJS.Timeout | undefined;
    // paging needs the two-page server; cells run one at a time, so swapping SERVER for the cell is safe.
    const saved = { ...SERVER };
    // futureblock: SDK-free server, so the unknown block reaches the client as sent (server/future_server.mjs).
    if (scenario === 'futureblock' && !process.env.SEAMS_SERVER_CMD) Object.assign(SERVER, { command: process.execPath, args: [path.join(ROOT, 'server/future_server.mjs')] });
    // compat-*: same SDK-free server with one forward-compatibility quirk (compat-none is the control).
    if (scenario.startsWith('compat-') && !process.env.SEAMS_SERVER_CMD) Object.assign(SERVER, { command: process.execPath, args: [path.join(ROOT, 'server/future_server.mjs'), '--compat', scenario.slice(7)] });
    if (scenario === 'paging' && !process.env.SEAMS_SERVER_CMD) Object.assign(SERVER, { command: process.execPath, args: [path.join(ROOT, 'server/paged_server.mjs')] });
    try {
        return await Promise.race([
            runCell(clientName, scenario, capMs),
            new Promise<Result>(resolve => (timer = setTimeout(() => resolve({ client: clientName, clientVersion: '?', scenario, transport: 'stdio', outcome: `cell timeout after ${cellMs} ms`, durationMs: cellMs, detail: null }), cellMs)))
        ]);
    } finally {
        clearTimeout(timer);
        Object.assign(SERVER, saved);
        for (const pid of await descendants()) if (!before.has(pid)) try { process.kill(pid, 'SIGKILL'); } catch {}
    }
}

// Scenario "dupname" (not nightly): two stdio servers connected to one client both expose "search" ("from A" / "from B"),
// plus only_a / only_b (server/server.ts, SEAMS_DUP). Each client is wired the way its framework documents multi-server
// setups, default options. Recorded: the tool names the model is offered, what a model call of each "search"-like name
// runs, and any warning or error. The MCP spec has no rule for this; the class names what the client did.
const dupCmd = (id: string) => ({ command: 'env', args: [`SEAMS_DUP=${id}`, SERVER.command, ...SERVER.args] });
type DupClient = { version: string; names: string[]; call(name: string): Promise<unknown>; close(): Promise<void> };
const DUP_PY = new Set(['pydantic-ai', 'openai-agents', 'adk', 'crewai', 'llamaindex', 'smolagents', 'agno', 'semantic-kernel', 'haystack', 'openhands', 'strands', 'camel', 'langchain-py', 'mcp-use', 'agentscope', 'agent-framework']);
// One MCP connection per client object and no multi-server tool aggregation in the package.
const DUP_SINGLE = new Set(['mcp-sdk', 'rmcp', 'go-sdk']);
const DUP_TS: Record<string, () => Promise<DupClient>> = {
    langchain: async () => {
        const { MultiServerMCPClient } = await import('@langchain/mcp-adapters');
        const client = new MultiServerMCPClient({ mcpServers: { a: { transport: 'stdio', ...dupCmd('a'), stderr: 'ignore' }, b: { transport: 'stdio', ...dupCmd('b'), stderr: 'ignore' } } as never });
        const tools = await client.getTools();
        // ToolNode looks tools up by name in a map built from this list.
        const byName = new Map(tools.map(t => [t.name, t]));
        return { version: versionOf('@langchain/mcp-adapters'), names: tools.map(t => t.name), call: name => byName.get(name)!.invoke({}), close: () => client.close() };
    },
    mastra: async () => {
        const { MCPClient } = await import('@mastra/mcp');
        const mcp = new MCPClient({ id: `seams-dup-${process.pid}`, servers: { a: dupCmd('a'), b: dupCmd('b') } });
        const tools = (await mcp.listTools()) as Record<string, any>;
        return { version: versionOf('@mastra/mcp'), names: Object.keys(tools), call: name => tools[name].execute({}, {}), close: () => mcp.disconnect() };
    },
    genkit: async () => {
        const { genkit } = await import('genkit');
        const { createMcpHost } = await import('@genkit-ai/mcp');
        (await import('@genkit-ai/core')).setGenkitRuntimeConfig({ jsonSchemaMode: 'interpret' }); // as in CLIENTS.genkit
        const ai = genkit({});
        const host = createMcpHost({ name: 'seams', mcpServers: { a: dupCmd('a'), b: dupCmd('b') } });
        await host.ready();
        const tools = (await host.getActiveTools(ai)) as any[];
        const byName = new Map(tools.map(t => [t.__action.name, t]));
        return { version: versionOf('@genkit-ai/mcp'), names: tools.map(t => t.__action.name), call: name => byName.get(name)({}), close: () => host.close() };
    },
    cline: async () => {
        const { InMemoryMcpManager, createDefaultMcpServerClientFactory, createMcpTools } = await import(process.env.SEAMS_CLINE_CORE ?? '@cline/core');
        const manager = new InMemoryMcpManager({ clientFactory: createDefaultMcpServerClientFactory() });
        const tools: any[] = [];
        for (const id of ['a', 'b']) {
            await manager.registerServer({ name: id, transport: { type: 'stdio', ...dupCmd(id) } });
            tools.push(...(await createMcpTools({ serverName: id, provider: manager })));
        }
        const byName = new Map(tools.map(t => [t.name, t]));
        return { version: JSON.parse(readFileSync(path.join(ROOT, 'node_modules/@cline/core/package.json'), 'utf8')).version, names: tools.map(t => t.name), call: name => byName.get(name).execute({}, { agentId: 'seams', conversationId: 'c', iteration: 0 }), close: () => manager.dispose() };
    },
    gemini: async () => {
        // The CLI's tool registry: each discovered MCP tool registered under its name.
        const core: any = await import('@google/gemini-cli-core');
        const ctx = { sanitizationConfig: {}, emitMcpDiagnostic: () => {}, isTrustedFolder: () => true };
        const bus = new core.MessageBus(new core.PolicyEngine(), false, true);
        const tools: any[] = [];
        const conns: any[] = [];
        for (const id of ['a', 'b']) {
            const cfg = new core.MCPServerConfig(dupCmd(id).command, dupCmd(id).args, { ...process.env } as Record<string, string>);
            const mcp = await core.connectToMcpServer('0.0.0', id, cfg, false, new core.WorkspaceContext(process.cwd()), ctx);
            conns.push(mcp);
            tools.push(...(await core.discoverTools(id, cfg, mcp, ctx, bus)));
        }
        const byName = new Map(tools.map(t => [t.name, t]));
        return {
            version: versionOf('@google/gemini-cli-core'),
            names: tools.map(t => t.name),
            call: async name => (await byName.get(name).build({}).execute({ abortSignal: new AbortController().signal })).llmContent,
            close: async () => void (await Promise.all(conns.map(c => c.close())))
        };
    },
    // AI SDK: one client per server; the docs merge the tool sets with an object spread.
    'ai-sdk': async () => {
        const { createMCPClient } = await import('@ai-sdk/mcp');
        const stdio = await import('@ai-sdk/mcp/mcp-stdio');
        const StdioMCPTransport = ((stdio as Record<string, unknown>).StdioMCPTransport ?? stdio.Experimental_StdioMCPTransport) as typeof stdio.Experimental_StdioMCPTransport;
        const clients = await Promise.all(['a', 'b'].map(id => createMCPClient({ transport: new StdioMCPTransport({ ...dupCmd(id), stderr: 'ignore' }) })));
        const tools: Record<string, any> = { ...(await clients[0].tools()), ...(await clients[1].tools()) };
        return { version: versionOf('@ai-sdk/mcp'), names: Object.keys(tools), call: name => tools[name].execute({}, { toolCallId: 'c1', messages: [] }), close: async () => void (await Promise.all(clients.map(c => c.close()))) };
    },
    // mcp-use TS v2: one connection per server, createAiSdkTools per connection; merged like the AI SDK docs.
    'mcp-use-ts': async () => {
        process.env.MCP_USE_ANONYMIZED_TELEMETRY = 'false';
        const { MCPClient, createAiSdkTools } = (await import('@mcp-use/client')) as any;
        const client = MCPClient.fromDict({ mcpServers: { a: { ...dupCmd('a'), stderr: 'ignore' }, b: { ...dupCmd('b'), stderr: 'ignore' } } });
        const sets = [];
        for (const id of ['a', 'b']) sets.push(await createAiSdkTools(await client.createSession(id).then((s: any) => s.connector ?? s)));
        const tools: Record<string, any> = Object.assign({}, ...sets);
        return { version: JSON.parse(readFileSync(path.join(ROOT, 'node_modules/@mcp-use/client/package.json'), 'utf8')).version, names: Object.keys(tools), call: name => tools[name].execute({}), close: () => client.closeAllSessions() };
    },
    goose: async () => {
        const { gooseClient } = await import('../adapters/goose.ts');
        const sibling = path.resolve(ROOT, '../aaif-goose__goose/target/release/goose');
        const bin = process.env.SEAMS_GOOSE ?? (existsSync(sibling) ? sibling : 'goose');
        // goose's own form: 'ENV=val command args' (the name: prefix is newer than the 1.61 build).
        const ext = ['a', 'b'].flatMap(id => ['--with-extension', `SEAMS_DUP=${id} ${[SERVER.command, ...SERVER.args].join(' ')}`]);
        const c = await gooseClient(bin, [SERVER.command, ...SERVER.args], {}, ext);
        const names = ((await c.toolsList()) as { def: { function?: { name?: string } } }[]).map(t => t.def.function?.name ?? '');
        const { execFileSync } = await import('node:child_process');
        return { version: execFileSync(bin, ['--version']).toString().trim(), names, call: name => c.call(name, {}), close: c.close };
    },
    'openai-agents-js': async () => {
        const { Agent, MCPServerStdio, RunContext, invokeFunctionTool } = await import('@openai/agents');
        const servers = ['a', 'b'].map(id => new MCPServerStdio({ name: id, ...dupCmd(id) }));
        for (const s of servers) await s.connect();
        const runContext = new RunContext();
        const tools = (await new Agent({ name: 'lab', mcpServers: servers }).getAllTools(runContext)) as any[];
        const call = (name: string) => invokeFunctionTool({ tool: tools.find(t => t.name === name), runContext, input: '{}', details: { toolCall: { type: 'function_call', callId: 'c1', name, arguments: '{}' } } as never });
        return { version: versionOf('@openai/agents'), names: tools.map(t => t.name), call, close: async () => void (await Promise.all(servers.map(s => s.close()))) };
    },
    'claude-agent-sdk': async () => {
        const { claudeAgentClient } = await import('../adapters/claude-agent-sdk.ts');
        const servers = Object.fromEntries(['a', 'b'].map(id => [id, { type: 'stdio', ...dupCmd(id), alwaysLoad: true }]));
        const c = await claudeAgentClient({}, {}, versionOf('@anthropic-ai/claude-agent-sdk'), undefined, servers);
        const names = ((await c.toolsList()) as { def: { name?: string } }[]).map(t => t.def.name ?? '');
        return { version: c.version, names, call: name => c.call(name, {}), close: c.close };
    }
};

const DUP_WARN = /duplicate|conflict|overwrit|already|collid|collision|shadow|same name|skipping/i;
function classifyDup(r: { names?: string[]; search_names?: string[]; error?: string; warnings: string[] }) {
    if (r.error) return DUP_WARN.test(r.error) ? 'error on duplicate' : 'setup error';
    const hits = r.search_names ?? (r.names ?? []).filter(n => /search/.test(n));
    if (new Set(hits).size < hits.length) return 'both listed, same name';
    if (hits.length >= 2) return 'prefixed';
    if (hits.length === 1) return r.warnings.some(w => DUP_WARN.test(w)) ? 'warn + one dropped' : 'silent shadow';
    return 'no search tool listed';
}

async function runDupname(clientName: string): Promise<Result> {
    const t0 = Date.now();
    const base = { client: clientName, scenario: 'dupname', transport: 'stdio' as const };
    if (DUP_SINGLE.has(clientName)) return { ...base, clientVersion: 'n/a', outcome: 'n/a: single server', durationMs: 0, detail: null };
    if (clientName === 'litellm') return { ...base, clientVersion: 'n/a', outcome: 'not run (gateway; adapter fronts one server)', durationMs: 0, detail: null };
    const rep: { version?: string; names?: string[]; search_names?: string[]; calls?: Record<string, string>; error?: string; warnings: string[]; [k: string]: unknown } = { warnings: [] };
    if (DUP_PY.has(clientName)) {
        const { spawn } = await import('node:child_process');
        const proc = spawn(pyFor(clientName), [path.join(ROOT, 'adapters/py_driver.py'), clientName, JSON.stringify({ dup: { a: [dupCmd('a').command, ...dupCmd('a').args], b: [dupCmd('b').command, ...dupCmd('b').args] } })], { stdio: ['pipe', 'pipe', 'pipe'] });
        let out = '';
        let err = '';
        proc.stdout.on('data', d => (out += d));
        proc.stderr.on('data', d => (err += d));
        await new Promise(res => {
            const t = setTimeout(() => (proc.kill('SIGKILL'), res(null)), 180_000);
            proc.on('exit', () => (clearTimeout(t), res(null)));
        });
        const line = out.split('\n').find(l => l.startsWith('{"dup"'));
        Object.assign(rep, line ? JSON.parse(line).dup : { error: `driver gave no result: ${err.trim().split('\n').slice(-3).join(' | ')}` });
        // Frameworks that print warnings with their own handlers (rich, loguru) instead of logging.
        rep.warnings = [...rep.warnings.filter(w => DUP_WARN.test(w)), ...err.split('\n').filter(l => DUP_WARN.test(l)).map(l => `stderr: ${l.slice(0, 300)}`)];
    } else {
        const make = DUP_TS[clientName];
        if (!make) return { ...base, clientVersion: 'n/a', outcome: 'not run (no dupname adapter)', durationMs: 0, detail: null };
        // What the framework prints while it loads two servers.
        const orig = { warn: console.warn, error: console.error, log: console.log, info: console.info, debug: console.debug };
        for (const k of Object.keys(orig) as (keyof typeof orig)[]) console[k] = (...a: unknown[]) => void rep.warnings.push(`console.${k}: ${a.map(x => (typeof x === 'string' ? x : x instanceof Error ? x.message : JSON.stringify(plain(x)))).join(' ').slice(0, 300)}`);
        let client: DupClient | undefined;
        try {
            client = await make();
            rep.version = client.version;
            rep.names = client.names;
            rep.calls = {};
            for (const n of new Set(client.names.filter(x => /search/.test(x)))) {
                const r = await settle(client.call(n), 30_000);
                rep.calls[n] = (r.state === 'rejected' ? `raised ${r.error}` : r.state === 'pending' ? 'pending' : JSON.stringify(plain(r.value))).slice(0, 300);
            }
        } catch (e) {
            rep.error = (e instanceof Error ? e.message : String(e)).slice(0, 600);
        } finally {
            Object.assign(console, orig);
            await settle(client?.close() ?? Promise.resolve(), 15_000);
        }
        rep.warnings = rep.warnings.filter(w => DUP_WARN.test(w));
    }
    const cls = classifyDup(rep);
    const hit = (v: string) => (/from A/.test(v) ? 'A' : /from B/.test(v) ? 'B' : v.slice(0, 80));
    const calls = Object.entries(rep.calls ?? {}).map(([n, v]) => `${n} -> ${hit(v)}`).join(', ');
    const outcome = rep.error ? `${cls}: ${rep.error.slice(0, 200)}` : `${cls}; names [${(rep.names ?? []).join(', ')}]; ${calls}${rep.warnings.length ? `; warned: ${rep.warnings[0].slice(0, 160)}` : ''}`;
    return { ...base, clientVersion: rep.version ?? 'unknown', outcome, durationMs: Date.now() - t0, detail: rep };
}

async function runCell(clientName: string, scenario: string, capMs: number): Promise<Result> {
    const make = CLIENTS[clientName];
    if (!make) throw new Error(`unknown client: ${clientName} (${Object.keys(CLIENTS).join(', ')})`);
    if (scenario === 'session') return runSession(clientName, make, capMs);
    if (scenario === 'oldserver') return runOldServer(clientName, make, capMs);
    if (scenario === 'version') return runVersion(clientName, make, capMs);
    if (scenario === 'httptransport') return runHttpTransport(clientName, make, capMs);
    if (scenario === 'auth401') return runAuth401(clientName, make);
    if (scenario === 'dupname') return runDupname(clientName);
    if (scenario === 'stdiotransport') return runStdioTransport(clientName, make, capMs);
    // SEAMS_TARGET_URL runs the scenario against an already running Streamable HTTP server instead of a stdio child.
    const targetUrl = process.env.SEAMS_TARGET_URL;
    // That server writes its events where its own SEAMS_EVENT_LOG points; pass the same path here (emptied per run).
    const eventLog = targetUrl && process.env.SEAMS_EVENT_LOG ? (writeFileSync(process.env.SEAMS_EVENT_LOG, ''), process.env.SEAMS_EVENT_LOG) : path.join(mkdtempSync(path.join(tmpdir(), 'seams-')), 'events.log');
    // timeoutcancel: the client's own request timeout (SEAMS_TIMEOUT_MS overrides the 2 s default).
    const timeoutEnv = scenario === 'timeoutcancel' || scenario === 'maxtimeout' ? { SEAMS_TIMEOUT_MS: process.env.SEAMS_TIMEOUT_MS ?? '2000' } : {};
    // maxtimeout: adapters turn on reset-on-progress where the client has it as an option.
    if (scenario === 'maxtimeout') Object.assign(timeoutEnv, { SEAMS_PROGRESS_RESET: '1' });
    // subscribe: the stdio server gets lab://counter and resources.subscribe; adapters wire their update callbacks.
    if (scenario === 'subscribe') Object.assign(timeoutEnv, { SEAMS_SUBSCRIBE: '1' });
    // ressub / ressublegacy (2025 era forced) / ressubnone (2025 era, server without resources.subscribe) / ressubnone26.
    if (/^ressub/.test(scenario)) Object.assign(timeoutEnv, { SEAMS_SUBSCRIBE: /none/.test(scenario) ? 'nosub' : '1', ...(/legacy|none$/.test(scenario) && { SEAMS_LEGACY_ONLY: '1' }) });
    // elicit2: adapters register an elicitation handler (elicitAnswer); elicit2legacy forces the 2025 era on the server.
    if (scenario === 'elicit2' || scenario === 'elicit2legacy') Object.assign(timeoutEnv, { SEAMS_ELICIT: '1', ...(scenario === 'elicit2legacy' && { SEAMS_LEGACY_ONLY: '1' }) });
    // roots / rootslegacy (2025 era forced) / rootsnone: SEAMS_ROOTS=on|none; adapters with a roots API configure "proj a".
    // rootsnone is 2025-era only: -32601 is defined there, and on 2026-07-28 the server SDK won't ask without the capability.
    const rootsDirs = /^roots/.test(scenario) ? ['proj a', 'proj b'].map(d => path.join(realpathSync(mkdtempSync(path.join(tmpdir(), 'seams roots-'))), d)) : [];
    rootsDirs.forEach(d => mkdirSync(d));
    // sampling / samplinglegacy (2025 era forced): adapters with a sampling API register sampleAnswer (SEAMS_SAMPLING=1).
    // samplingnone: no handler, 2025 era (-32601 is a JSON-RPC answer; 2026-07-28 has no server-to-client requests).
    if (/^sampling/.test(scenario)) Object.assign(timeoutEnv, { ...(scenario !== 'samplingnone' && { SEAMS_SAMPLING: '1' }), ...(scenario !== 'sampling' && { SEAMS_LEGACY_ONLY: '1' }) });
    // logging / logginglegacy (2025 era forced) / loggingnone (2025 era, server without the logging capability):
    // adapters with a log callback forward messages to events (SEAMS_LOGGING=1). completion / completionlegacy.
    if (scenario === 'cancelrace') Object.assign(timeoutEnv, { SEAMS_STRAY_CANCEL: '1', SEAMS_LEGACY_ONLY: '1' });
    if (scenario === 'stderrflood') Object.assign(timeoutEnv, { SEAMS_STDERR_FLOOD: '1', SEAMS_LEGACY_ONLY: '1' });
    if (scenario === 'strayprogress') Object.assign(timeoutEnv, { SEAMS_STRAY_PROGRESS: '1', SEAMS_LEGACY_ONLY: '1' });
    if (scenario === 'elicomplete') Object.assign(timeoutEnv, { SEAMS_STRAY_COMPLETE: '1', SEAMS_LEGACY_ONLY: '1', SEAMS_ELICIT: '1' });
    if (/^logging/.test(scenario)) Object.assign(timeoutEnv, { SEAMS_LOGGING: '1', ...(scenario !== 'logging' && { SEAMS_LEGACY_ONLY: '1' }), ...(scenario === 'loggingnone' && { SEAMS_NO_LOGGING: '1' }) });
    // resblob: resources/read edge cases (blobs, two contents, template, misses); not in the nightly SCENARIOS.
    if (scenario === 'resblob') Object.assign(timeoutEnv, { SEAMS_RESBLOB: '1' });
    // promptget: prompts/get edge cases (arguments, roles, image/audio, embedded resources, resource_link, -32602); not nightly.
    if (scenario === 'promptget') Object.assign(timeoutEnv, { SEAMS_PROMPTGET: '1' });
    // toolmeta: tool metadata edge cases (inputSchema variants, names, outputSchema/structuredContent, annotations); not nightly.
    if (scenario === 'toolmeta') Object.assign(timeoutEnv, { SEAMS_TOOLMETA: '1' });
    const stderrFile = path.join(path.dirname(eventLog), `driver-stderr-${process.pid}-${Date.now()}.log`);
    if (scenario === 'toolmeta') Object.assign(timeoutEnv, { SEAMS_DRIVER_STDERR: stderrFile });
    if (/^completion/.test(scenario)) Object.assign(timeoutEnv, { SEAMS_COMPLETE: '1', ...(scenario !== 'completion' && { SEAMS_LEGACY_ONLY: '1' }) });
    if (rootsDirs.length) Object.assign(timeoutEnv, { SEAMS_ROOTS: scenario === 'rootsnone' ? 'none' : 'on', ...(scenario !== 'rootsnone' && { SEAMS_ROOTS_DIR: rootsDirs[0], SEAMS_ROOTS_URI: pathToFileURL(rootsDirs[0]).href }), ...(scenario !== 'roots' && { SEAMS_LEGACY_ONLY: '1' }) });
    // srvcancel (2025 era forced) / srvcancel26: both handlers on; slow handlers mark their end in the event log
    // (process.env for in-process adapters, the env for drivers); drivers keep stderr in a file.
    if (/^srvcancel/.test(scenario)) {
        Object.assign(timeoutEnv, { SEAMS_ELICIT: '1', SEAMS_SAMPLING: '1', SEAMS_HANDLER_LOG: eventLog, SEAMS_DRIVER_STDERR: stderrFile, ...(scenario === 'srvcancel' && { SEAMS_LEGACY_ONLY: '1' }) });
        process.env.SEAMS_HANDLER_LOG = eventLog;
    }
    const made = await make({ SEAMS_EVENT_LOG: eventLog, ...timeoutEnv }, targetUrl ? { url: targetUrl } : undefined).catch((e: Error) => {
        if (scenario !== 'toolmeta') throw e;
        return e;
    });
    // toolmeta: a client that cannot load the tool list at all is the result, with the driver's last error line.
    if (made instanceof Error) {
        const err = existsSync(stderrFile) ? readFileSync(stderrFile, 'utf8').trim().split('\n') : [];
        const last = err.filter(l => /^\w*(Error|Exception)\b|^\w+Error:/.test(l)).pop() ?? made.message;
        return { client: clientName, clientVersion: 'unknown', scenario, transport: targetUrl ? 'http' : 'stdio', outcome: `CONNECT FAILS: ${last.slice(0, 200)}`, durationMs: 0, detail: { error: made.message, stderr: err.slice(-30) } } as Result;
    }
    const client = made;
    const base = { client: clientName, clientVersion: client.version, scenario, transport: (targetUrl ? 'http' : 'stdio') as 'stdio' };
    try {
        if (client.unsupported?.includes(scenario)) return { ...base, outcome: 'unsupported', durationMs: 0, detail: null };
        if (scenario === 'errors') {
            const r = await settle(client.call('fail', { mode: 'isError' }), capMs);
            const outcome = r.state === 'rejected' ? 'thrown error' : r.state === 'pending' ? 'pending' : errorShape(r.value);
            return { ...base, outcome, durationMs: r.durationMs, detail: r };
        }
        if (scenario === 'utf8') {
            // Spec transports: messages are UTF-8, newline-delimited, MUST NOT contain embedded newlines. The argument must
            // reach the server and come back (in content text and structuredContent) unchanged.
            const city = process.env.SEAMS_UTF8_CITY ?? 'a\u2028b\u2029c\r\nd\t\u{1F600}e\u0301 \\"q\u00a0';
            const r = await settle(client.call('weather', { city }), Math.min(capMs, 15_000));
            const found = (v: unknown, d = 0): boolean => d < 12 && (typeof v === 'string' ? v.includes(city) || (() => { try { return found(JSON.parse(v), d + 1); } catch { return false; } })() : !!v && typeof v === 'object' && Object.values(v).some(x => found(x, d + 1)));
            const server = existsSync(eventLog) ? readFileSync(eventLog, 'utf8') : '';
            const outcome = r.state !== 'resolved' ? describe(r) : found(r.value) ? 'round-trips intact' : `changed: ${JSON.stringify(r.value).slice(0, 160)}`;
            return { ...base, outcome, durationMs: r.durationMs, detail: { r, server: server.split('\n').filter(l => l.includes('weather')).slice(0, 3) } };
        }
        if (scenario === 'cancelrace' || scenario === 'elicomplete' || scenario === 'stderrflood' || scenario === 'strayprogress') {
            // Each result is preceded by a stray notifications/cancelled and a response to an unknown id (server.ts).
            const rs = [];
            for (let i = 0; i < 3; i++) rs.push(await settle(client.call('weather', { city: `race-${i}` }), Math.min(capMs, 15_000)));
            const ok = rs.filter(r => r.state === 'resolved' && errorShape(r.value) === 'success').length;
            return { ...base, outcome: ok === rs.length ? ({ cancelrace: 'ignores stray cancel and response', elicomplete: 'ignores unknown elicitation/complete', stderrflood: 'survives stderr flood', strayprogress: 'ignores unknown progress token' } as Record<string, string>)[scenario] : `${ok}/${rs.length} calls ok: ${describe(rs.find(r => !(r.state === 'resolved' && errorShape(r.value) === 'success'))!)}`, durationMs: rs.reduce((a, r) => a + r.durationMs, 0), detail: rs };
        }
        if (scenario === 'hang') {
            const r = await settle(client.call('fail', { mode: 'hang' }), capMs);
            return { ...base, outcome: r.state === 'pending' ? `still pending after ${capMs} ms` : r.state, durationMs: r.durationMs, detail: r };
        }
        if (scenario === 'cancel') {
            const ac = new AbortController();
            setTimeout(() => ac.abort(new Error('seams-lab abort')), 1500);
            const r = await settle(client.call('slow_task', { seconds: 5 }, { signal: ac.signal }), capMs);
            await new Promise(res => setTimeout(res, 5000)); // let the server finish or stop
            const server = existsSync(eventLog) ? readFileSync(eventLog, 'utf8').trim().split('\n') : [];
            // Only the tool's own stop line: the log also has recv/sent lines that mention 'cancelled'.
            const stopped = server.some(l => l.startsWith('slow_task cancelled after'));
            return { ...base, outcome: stopped ? 'server stopped' : 'server ran to the end', durationMs: r.durationMs, detail: { client: r, server } };
        }
        if (scenario === 'big') {
            const bytes = 40 * 1024 * 1024;
            const r = await settle(client.call('big_output', { bytes }), capMs);
            // A client that drops the connection on an oversized message may never recover (openai/codex#65857).
            const next = await settle(client.call('weather', { city: 'after-big' }), Math.min(capMs, 15_000));
            const nextOk = next.state === 'resolved' && errorShape(next.value) === 'success';
            const first = r.state === 'resolved' ? `40 MB in ${r.durationMs} ms` : r.state;
            return { ...base, outcome: nextOk ? first : `${first}; next call: ${describe(next)}`, durationMs: r.durationMs, detail: { state: r.state, ...(r.state === 'rejected' && { error: r.error }), next } };
        }
        if (scenario === 'exit') {
            const r = await settle(client.call('fail', { mode: 'exit' }), Math.min(capMs, 15_000));
            return { ...base, outcome: r.state === 'rejected' ? 'rejected' : describe(r), durationMs: r.durationMs, detail: r };
        }
        if (scenario === 'restart') {
            // The stdio server exits mid-call; do later calls on the same client work again?
            await settle(client.call('fail', { mode: 'exit' }), Math.min(capMs, 15_000));
            await new Promise(res => setTimeout(res, 1000));
            const next = [];
            for (let i = 0; i < 2; i++) next.push(await settle(client.call('weather', { city: `after-${i}` }), Math.min(capMs, 15_000)));
            const ok = next.filter(r => r.state === 'resolved' && errorShape(r.value) === 'success').length;
            const outcome = ok === next.length ? 'recovers' : ok > 0 ? 'recovers on a later call' : `stays dead: ${describe(next[0])}`;
            return { ...base, outcome, durationMs: next.reduce((a, r) => a + r.durationMs, 0), detail: next };
        }
        if (scenario === 'parallel') {
            const n = 50;
            const t0 = Date.now();
            const rs = await Promise.all(Array.from({ length: n }, (_, i) => settle(client.call('weather', { city: `city-${i}` }), capMs)));
            const mixed = rs.filter((r, i) => r.state === 'resolved' && !new RegExp(`city-${i}(?!\\d)`).test(JSON.stringify(r.value))).length;
            const failed = rs.filter(r => r.state !== 'resolved').length;
            const outcome = failed ? `${failed} of ${n} failed` : mixed ? `${mixed} of ${n} answers mixed up` : 'correct';
            return { ...base, outcome, durationMs: Date.now() - t0, detail: { failed, mixed, firstError: rs.find(r => r.state === 'rejected') } };
        }
        if (scenario === 'struct') {
            // A result with structuredContent and an empty content list: does the data reach the caller?
            const r = await settle(client.call('weather_struct_only', { city: 'Oslo' }), Math.min(capMs, 30_000));
            const seen = r.state === 'resolved' && /tempC/.test(JSON.stringify(r.value));
            const outcome = r.state !== 'resolved' ? describe(r) : seen ? 'data reaches the caller' : 'data lost';
            return { ...base, outcome, durationMs: r.durationMs, detail: r };
        }
        if (scenario === 'long') {
            // A healthy 70 s job that reports progress every second: past the common 60 s default timeout.
            const seconds = 70;
            const r = await settle(client.call('slow_progress', { seconds }), Math.max(capMs, (seconds + 15) * 1000));
            const ended = r.state === 'resolved' && JSON.stringify(r.value).includes('finished') ? 'completes' : r.state === 'pending' ? 'pending' : `killed after ${Math.round(r.durationMs / 1000)} s`;
            // Whether the request carried a progressToken: without one the server can't report progress,
            // so a client that resets its timeout on progress still dies at its default (n8n#46404).
            const readServer = () => (existsSync(eventLog) ? readFileSync(eventLog, 'utf8').trim().split('\n') : []);
            const deadline = Date.now() + Math.max(1000, (seconds + 5) * 1000 - r.durationMs);
            while (!readServer().some(l => l.includes('slow_progress') && l.includes('progress token')) && Date.now() < deadline) await new Promise(res => setTimeout(res, 500));
            const server = readServer();
            const tokenLine = server.find(l => l.includes('slow_progress') && l.includes('progress token'));
            const token = !tokenLine ? 'unknown' : /progress token: none/.test(tokenLine) ? 'none' : 'sent';
            const outcome = token === 'none' ? `${ended}, no progress token` : ended;
            return { ...base, outcome, durationMs: r.durationMs, detail: { ...r, progressToken: token, server } };
        }
        if (scenario.startsWith('compat-')) {
            // The tool and, where the client exposes it, resources/read must still return "known text";
            // for compat-notify the server also logs any response the client sends to its notification (spec: MUST NOT).
            const tool = await settle(client.call('compat_tool', {}), Math.min(capMs, 30_000));
            const ok = (r: Settled) => (r.state === 'resolved' && JSON.stringify(r.value).includes('known text') ? 'ok' : `lost (${describe(r).slice(0, 70)})`);
            const read = client.extra?.['resources.read'];
            const res = read ? await settle(read('lab://compat'), Math.min(capMs, 30_000)) : undefined;
            const get = client.extra?.['prompts.get'];
            const pg = get ? await settle(get(JSON.stringify({ name: 'pg_compat', arguments: {} })), Math.min(capMs, 30_000)) : undefined;
            await new Promise(r => setTimeout(r, 500));
            const server = existsSync(eventLog) ? readFileSync(eventLog, 'utf8').trim().split('\n') : [];
            const answered = server.some(l => l.startsWith('client sent a response'));
            const outcome = `tool: ${ok(tool)}; resource: ${res ? ok(res) : 'no resources API'}; prompt: ${pg ? ok(pg) : 'no prompts API'}${scenario === 'compat-notify' ? `; ${answered ? 'answered the notification' : 'no reply to notification'}` : ''}`;
            return { ...base, outcome, durationMs: tool.durationMs + (res?.durationMs ?? 0), detail: { tool, res, pg, server } };
        }
        if (scenario === 'future') {
            const one = async (tool: string) => {
                const r = await settle(client.call(tool, {}), Math.min(capMs, 30_000));
                const text = JSON.stringify(r.state === 'resolved' ? r.value : '');
                return { r, verdict: r.state !== 'resolved' ? `lost (${describe(r).slice(0, 60)})` : text.includes('known text') ? 'ok' : 'text lost' };
            };
            const fields = await one('future_fields');
            const block = await one('future_block');
            return { ...base, outcome: `extra fields: ${fields.verdict}; unknown block: ${block.verdict}`, durationMs: fields.r.durationMs + block.r.durationMs, detail: { fields: fields.r, block: block.r } };
        }
        if (scenario === 'paging') {
            // Run with SEAMS_SERVER_CMD='["node","server/paged_server.mjs"]': the tool is only on page 2 of tools/list.
            const r = await settle(client.call('second_page_tool', {}), Math.min(capMs, 30_000));
            const ok = r.state === 'resolved' && /second_page_tool ran/.test(JSON.stringify(r.value));
            return { ...base, outcome: ok ? 'finds page-2 tool' : `page-2 tool missing: ${describe(r)}`, durationMs: r.durationMs, detail: r };
        }
        if (scenario === 'pagingprompts' || scenario === 'pagingresources') {
            // Same paged server: prompts/list, resources/list and resources/templates/list put second_page_* on page 2.
            // Spec 2025-11-25 server/utilities/pagination: cursors are opaque; a missing nextCursor means the end.
            // Each step goes through the client's own public API (Client.extra); a client without one is skipped.
            const steps: [string, Extra, string | undefined, RegExp][] =
                scenario === 'pagingprompts'
                    ? [['list', 'prompts.list', undefined, /second_page_prompt/], ['get', 'prompts.get', 'second_page_prompt', /second_page_prompt text/]]
                    : [
                          ['list', 'resources.list', undefined, /second_page_resource/],
                          ['templates', 'resources.templates', undefined, /second_page_template/],
                          ['read', 'resources.read', 'lab://second_page_resource', /second_page_resource text/]
                      ];
            const have = steps.filter(([, method]) => client.extra?.[method]);
            if (!have.length) return { ...base, outcome: `no ${scenario === 'pagingprompts' ? 'prompts' : 'resources'} API`, durationMs: 0, detail: null };
            const detail: Record<string, Settled> = {};
            const parts = [];
            for (const [label, method, arg, want] of have) {
                const r = await settle(client.extra![method]!(arg), Math.min(capMs, 30_000));
                detail[label] = r;
                const text = JSON.stringify(r.state === 'resolved' ? r.value : '');
                const verdict = r.state !== 'resolved' ? describe(r) : want.test(text) ? 'ok' : label === 'get' || label === 'read' ? `page-2 item missing (${text.slice(0, 60)})` : /first_page/.test(text) ? (/nextCursor|next_cursor/.test(text) ? 'page 1 + nextCursor (caller pages)' : 'page 1 only') : `empty (${text.slice(0, 60)})`;
                parts.push(`${label}: ${verdict}`);
            }
            return { ...base, outcome: parts.join('; '), durationMs: Object.values(detail).reduce((a, r) => a + r.durationMs, 0), detail };
        }
        if (scenario === 'embedded') {
            // An embedded text resource next to a text block: does the resource text reach the caller?
            const r = await settle(client.call('read_doc', {}), Math.min(capMs, 30_000));
            const t = JSON.stringify(r.state === 'resolved' ? r.value : r.state === 'rejected' ? r.error : '');
            const outcome = r.state !== 'resolved' ? describe(r) : /Hold the button/.test(t) ? 'resource text reaches caller' : 'resource text lost';
            return { ...base, outcome, durationMs: r.durationMs, detail: r };
        }
        if (scenario === 'media') {
            // Text + image + resource_link (2025-06-18) in one result: what reaches the caller?
            const r = await settle(client.call('media', {}), Math.min(capMs, 30_000));
            const t = JSON.stringify(r.state === 'resolved' ? r.value : r.state === 'rejected' ? r.error : '');
            const seen = [/here is the chart/.test(t) && 'text', /ZmFrZXBuZw|image/i.test(t) && 'image', /faq\.md/.test(t) && 'link'].filter(Boolean);
            const outcome = r.state !== 'resolved' ? describe(r) : `reaches caller: ${seen.join('+') || 'nothing'}`;
            return { ...base, outcome, durationMs: r.durationMs, detail: r };
        }
        if (scenario === 'timeoutretry') {
            // A 40 s tool against a client whose default timeout is shorter: how many times does the server start it?
            const r = await settle(client.call('slow_task', { seconds: 40 }), Math.max(capMs, 150_000));
            await new Promise(res => setTimeout(res, 3000));
            const server = existsSync(eventLog) ? readFileSync(eventLog, 'utf8').trim().split('\n') : [];
            const starts = server.filter(l => l.includes('slow_task started')).length;
            return { ...base, outcome: `${describe(r)}; server started the tool ${starts}x`, durationMs: r.durationMs, detail: { client: r, server } };
        }
        if (scenario === 'timeoutcancel') {
            // Spec 2025-11-25 lifecycle#timeouts: when the client's own request timeout fires, it SHOULD send
            // notifications/cancelled for that request and stop waiting. Each adapter sets SEAMS_TIMEOUT_MS through the
            // client's public option; a client without one below 6 s marks 'timeout' unsupported.
            if (client.unsupported?.includes('timeout')) return { ...base, outcome: 'no short timeout', durationMs: 0, detail: null };
            const t0 = Date.now();
            const r = await settle(client.call('slow_task', { seconds: 6 }), Math.min(capMs, 15_000));
            await new Promise(res => setTimeout(res, Math.max(0, 7500 - (Date.now() - t0)))); // let the server finish or stop
            const server = existsSync(eventLog) ? readFileSync(eventLog, 'utf8').trim().split('\n') : [];
            const calls = server.flatMap(l => (m => (m ? [`${m[1]}:${m[2]}`] : []))(/^recv pid=(\d+) tools\/call id=(\S+) tool=slow_task/.exec(l)));
            const cancels = server.flatMap(l => (m => (m && calls.includes(`${m[1]}:${m[2]}`) ? [m[3]] : []))(/^recv pid=(\d+) cancelled requestId=(\S+) reason=(.*)$/.exec(l)));
            const stoppedAt = server.map(l => /slow_task cancelled after (\d+)s/.exec(l)?.[1]).find(Boolean);
            const tool = stoppedAt ? `stopped after ${stoppedAt} s` : server.some(l => l.includes('slow_task finished')) ? 'ran to the end' : 'no finish (process gone)';
            const settled = r.state === 'pending' ? 'still pending at 15 s' : `${describe(r)} at ${r.durationMs} ms`;
            const outcome = `${cancels.length ? 'cancel sent' : 'no cancel'}; tool ${tool}; call ${settled}${calls.length > 1 ? `; tool called ${calls.length}x` : ''}`;
            return { ...base, outcome, durationMs: r.durationMs, detail: { client: r, timeoutMs: Number(process.env.SEAMS_TIMEOUT_MS ?? 2000), cancels, server } };
        }
        if (scenario === 'maxtimeout') {
            // Spec 2025-11-25 lifecycle#timeouts: a client MAY reset its timeout on progress, but SHOULD always enforce
            // a maximum. endless_progress reports progress every 500 ms and never returns. SEAMS_TIMEOUT_MS (2 s) goes
            // through each client's public timeout; SEAMS_PROGRESS_RESET asks adapters to turn on reset-on-progress
            // where it is an option. Then stray_progress checks progress for an unknown token and after the result.
            if (client.unsupported?.includes('timeout')) return { ...base, outcome: 'no short timeout', durationMs: 0, detail: null };
            const timeoutMs = Number(process.env.SEAMS_TIMEOUT_MS ?? 2000);
            const noise: string[] = [];
            const onNoise = (e: unknown) => noise.push(String(e instanceof Error ? e.message : e).slice(0, 200));
            const logged: string[] = [];
            const [err, warn] = [console.error, console.warn];
            console.error = console.warn = (...a: unknown[]) => void logged.push(a.map(String).join(' ').slice(0, 200));
            process.on('unhandledRejection', onNoise);
            process.on('uncaughtException', onNoise);
            const readServer = () => (existsSync(eventLog) ? readFileSync(eventLog, 'utf8').trim().split('\n') : []);
            try {
                const r = await settle(client.call('endless_progress', {}), 35_000);
                const token = /token=(\S+)/.exec(readServer().find(l => l.startsWith('endless_progress started')) ?? '')?.[1];
                const s = Math.round(r.durationMs / 100) / 10;
                const ended = r.state === 'pending' ? 'runs past 35 s (no max timeout)'
                    : token === 'none' ? `no progress token (ends at ${s} s)`
                    // +3 s: goose's round trip through the fake model adds ~2 s on top of its own timeout.
                    : r.durationMs < timeoutMs + 3000 ? `no progress reset (ends at ${s} s)`
                    : `ends at ${s} s (max timeout enforced)`;
                const before = [noise.length, logged.length];
                const stray = await settle(client.call('stray_progress', {}), 15_000);
                await new Promise(res => setTimeout(res, 800));
                const after = await settle(client.call('weather', { city: 'Oslo' }), 15_000);
                const strayNoise = noise.slice(before[0]);
                const strayLogs = logged.slice(before[1]).filter(l => /progress|token/i.test(l));
                const afterOk = after.state === 'resolved' && errorShape(after.value) === 'success';
                const strayOutcome = !afterOk ? `client broken after (${describe(after)})` : strayNoise.length ? `unhandled error: ${strayNoise[0].slice(0, 80)}` : strayLogs.length ? `logs: ${strayLogs[0].slice(0, 80)}` : 'ignored';
                const server = readServer();
                const outcome = `${ended}; stray progress: ${strayOutcome}${r.state === 'rejected' ? ` (${r.error.slice(0, 60)})` : ''}`;
                return { ...base, outcome, durationMs: r.durationMs, detail: { timeoutMs, token, call: r, stray, after, noise, logged: logged.slice(0, 20), server } };
            } finally {
                [console.error, console.warn] = [err, warn];
                process.off('unhandledRejection', onNoise);
                process.off('uncaughtException', onNoise);
            }
        }
        if (scenario === 'subscribe') {
            // Spec 2025-11-25 server/resources#subscriptions: with resources.subscribe the client sends resources/subscribe,
            // the server sends notifications/resources/updated, the client MAY re-read; resources/unsubscribe stops them.
            // list_changed: the client SHOULD treat its resource list as stale. 2026-07-28 moves both onto one
            // subscriptions/listen stream (filter resourceSubscriptions / resourcesListChanged); a modern-era client
            // is judged by that, not by resources/subscribe. Everything goes through the client's own public API.
            const URI = 'lab://counter';
            const readServer = () => (existsSync(eventLog) ? readFileSync(eventLog, 'utf8').trim().split('\n') : []);
            const wait = (ms: number) => new Promise(res => setTimeout(res, ms));
            const ex = client.extra ?? {};
            const events = client.events ?? [];
            const updates = () => events.filter(e => e.kind === 'updated' && e.uri === URI).length;
            const changes = () => events.filter(e => e.kind === 'list_changed').length;
            const bump = (times: number, listChanged = false) => settle(client.call('bump_counter', { times, ...(listChanged && { listChanged }) }), 20_000);
            const counterOf = (r: Settled | undefined) => Number(/counter=(\d+)/.exec(JSON.stringify(r?.state === 'resolved' ? r.value : ''))?.[1]);
            const short = (r: Settled) => (r.state === 'rejected' ? `fails: ${r.error.slice(0, 70)}` : r.state);
            const era = () => {
                const s = readServer();
                return /version=(\S+)/.exec(s.find(l => l.startsWith('initialized')) ?? '')?.[1] ?? (s.some(l => /server\/discover|subscriptions\/listen/.test(l)) ? '2026-07-28' : 'unknown');
            };
            // list_changed: the client's own callback, a resources/list it sends by itself, and its list API afterwards
            // (listed once first, so a caching client has something to invalidate; matched on "extra-N"/"extra_N":
            // some list APIs return names, not URIs). Run before the test subscribes (the client's own wiring) and after.
            const listChanged = async () => {
                if (ex['resources.list']) await settle(ex['resources.list'](), 15_000);
                const mark = readServer().length;
                const [before, b] = [changes(), await bump(0, true)];
                await wait(1500);
                const extra = /list_changed (lab:\/\/extra-\d+)/.exec(readServer().slice(mark).join('\n'))?.[1];
                const relisted = readServer().slice(mark).some(l => / resources\/list /.test(l));
                const listed = ex['resources.list'] && extra ? await settle(ex['resources.list'](), 15_000) : undefined;
                const listText = JSON.stringify(listed?.state === 'resolved' ? listed.value : '');
                // A client that spawns a server per call (litellm, llamaindex) loses the server's state: not a stale cache.
                const pids = new Set(readServer().filter(l => l.startsWith('recv ') && !/server\/discover/.test(l)).map(l => /pid=(\d+)/.exec(l)?.[1]));
                const fresh = listed && (listed.state !== 'resolved' ? short(listed) : !/\bcounter\b/.test(listText) ? `list API unusable (${listText.slice(0, 50)})` : new RegExp(`extra[-_]${extra!.split('-').pop()}(?!\\d)`).test(listText) ? 'list fresh' : pids.size > 1 ? 'new server per call' : 'list stale');
                const cb = client.events ? (changes() > before ? 'callback' : 'no callback') : '';
                return { b, text: [cb, relisted ? 're-lists' : '', fresh ?? ''].filter(Boolean).join(', ') || 'nothing', listed };
            };
            const lc0 = await listChanged();
            if (!ex['resources.subscribe']) return { ...base, outcome: `no subscription API; list_changed: ${lc0.text}; era ${era()}`, durationMs: lc0.b.durationMs, detail: { listChanged: lc0, server: readServer() } };
            const sub = await settle(ex['resources.subscribe'](URI), 15_000);
            await wait(300); // some clients return from subscribe before the listen stream is acknowledged
            const b3 = await bump(3);
            await wait(700);
            const got = updates();
            const reread = ex['resources.read'] ? await settle(ex['resources.read'](URI), 15_000) : undefined;
            const want = counterOf(b3);
            const reRead = !reread ? 'no read API' : reread.state !== 'resolved' ? `re-read ${short(reread)}` : counterOf(reread) === want ? 're-read new value' : `re-read stale (${counterOf(reread)} vs ${want})`;
            const lc = await listChanged();
            let unsub: Settled | undefined;
            let after = 0;
            if (ex['resources.unsubscribe']) {
                unsub = await settle(ex['resources.unsubscribe'](URI), 15_000);
                const n = updates();
                await bump(2);
                await wait(700);
                after = updates() - n;
            }
            const server = readServer();
            const sent = /updated=(\S+)/.exec(server.find(l => l.startsWith('bump_counter') && /counter=\d+ updated=(sent|skipped)/.test(l)) ?? '')?.[1];
            const unsubText = !unsub ? 'no unsubscribe API' : unsub.state !== 'resolved' ? `unsubscribe ${short(unsub)}` : after ? `${after} updates after unsubscribe` : 'quiet after unsubscribe';
            const subText = sub.state === 'resolved' ? '' : `subscribe ${short(sub)}; `;
            const lcText = lc0.text === lc.text ? lc.text : `${lc0.text}, subscribed: ${lc.text}`;
            const outcome = `${subText}updates ${got}/3${sent && sent !== 'sent,sent,sent' ? ` (server: ${sent})` : ''}; ${reRead}; list_changed: ${lcText}; ${unsubText}; era ${era()}`;
            return { ...base, outcome, durationMs: b3.durationMs, detail: { listChanged0: lc0, sub, b3, reread, listChanged: lc, unsub, after, events, server } };
        }
        if (scenario === 'cancelhygiene') {
            // Cancellation rules (spec 2025-11-25): never cancel initialize or a request that already finished; after an
            // abort the caller stops waiting, and a response that arrives after the cancel must not break the client.
            if (client.unsupported?.includes('cancel')) return { ...base, outcome: 'unsupported', durationMs: 0, detail: null };
            const noise: string[] = [];
            const onNoise = (e: unknown) => noise.push(String(e instanceof Error ? e.message : e).slice(0, 200));
            process.on('unhandledRejection', onNoise);
            process.on('uncaughtException', onNoise);
            const wait = (ms: number) => new Promise(res => setTimeout(res, ms));
            try {
                // Stale: one long-lived signal for two calls that finish, aborted afterwards (typescript-sdk#3090).
                const shared = new AbortController();
                const stale = [];
                for (let i = 0; i < 2; i++) stale.push(await settle(client.call('weather', { city: `stale-${i}` }, { signal: shared.signal }), Math.min(capMs, 15_000)));
                await wait(300);
                shared.abort(new Error('seams-lab stale abort'));
                await wait(1500);
                // Late response: the server ignores the cancel and still answers at 3 s.
                const ac = new AbortController();
                setTimeout(() => ac.abort(new Error('seams-lab abort')), 800);
                const late = await settle(client.call('slow_task', { seconds: 3, ignoreCancel: true }, { signal: ac.signal }), Math.min(capMs, 10_000));
                await wait(Math.max(0, 4000 - late.durationMs));
                const after = await settle(client.call('weather', { city: 'after-late' }), Math.min(capMs, 15_000));
                await wait(300);
                const server = existsSync(eventLog) ? readFileSync(eventLog, 'utf8').trim().split('\n') : [];
                // Opening requests: initialize, or server/discover on 2026-07-28 (a client may probe with one, then send the other).
                // Ids are keyed by server pid: a client that starts a server per call reuses the same ids.
                const opening = new Map(server.flatMap(l => (m => (m ? [[`${m[1]}:${m[3]}`, m[2]] as const] : []))(/^recv pid=(\d+) (initialize|server\/discover) id=(\S+)/.exec(l))));
                const tools = new Map(server.flatMap(l => (m => (m ? [[`${m[1]}:${m[2]}`, m[3]] as const] : []))(/^recv pid=(\d+) tools\/call id=(\S+) tool=(\S+)/.exec(l))));
                const cancels = server.flatMap(l => (m => (m ? [`${m[1]}:${m[2]}`] : []))(/^recv pid=(\d+) cancelled requestId=(\S+)/.exec(l)));
                const initCancelled = [...new Set(cancels.filter(id => opening.has(id)).map(id => opening.get(id)))];
                const staleCancels = cancels.filter(id => tools.get(id) === 'weather').length;
                const unknown = cancels.filter(id => !opening.has(id) && !tools.has(id)).length;
                const staleOk = stale.every(r => r.state === 'resolved' && errorShape(r.value) === 'success');
                const abort = late.state === 'pending' ? 'hangs' : late.durationMs < 2300 ? 'stops waiting' : `waits for server (${describe(late)})`;
                const afterOk = after.state === 'resolved' && errorShape(after.value) === 'success';
                const outcome = [
                    `init: ${!opening.size ? 'unknown' : initCancelled.length ? `${initCancelled.join('+')} cancelled` : 'ok'}`,
                    `stale: ${!staleOk ? `calls failed (${describe(stale.find(r => r.state !== 'resolved' || errorShape(r.value) !== 'success')!)})` : staleCancels ? `${staleCancels} cancelled for completed` : 'ok'}`,
                    ...(unknown ? [`${unknown} cancels for unknown ids`] : []),
                    `abort: ${abort}`,
                    `after late response: ${afterOk ? 'healthy' : describe(after)}`,
                    ...(noise.length ? [`unhandled errors: ${noise.length}`] : [])
                ].join('; ');
                return { ...base, outcome, durationMs: late.durationMs, detail: { stale, late, after, noise, server } };
            } finally {
                process.off('unhandledRejection', onNoise);
                process.off('uncaughtException', onNoise);
            }
        }
        if (scenario === 'serverping') {
            // Server pings the client twice: idle, 500 ms after notifications/initialized, and inside a tools/call of
            // ping_me as a related request. Spec 2025-11-25 basic/utilities/ping: the receiver MUST answer promptly with {}.
            // 2026-07-28 removed ping (changelog item 5), so on that era nothing is sent and nothing is required.
            const warm = await settle(client.call('weather', { city: 'Oslo' }), Math.min(capMs, 15_000));
            await new Promise(res => setTimeout(res, 6000)); // the idle ping waits up to 5 s for an answer
            const r = await settle(client.call('ping_me', {}), Math.min(capMs, 20_000));
            await new Promise(res => setTimeout(res, 300));
            const server = existsSync(eventLog) ? readFileSync(eventLog, 'utf8').trim().split('\n') : [];
            const versions = [...new Set(server.map(l => /^initialized pid=\d+ version=(\S+)/.exec(l)?.[1]).filter(Boolean))];
            const modern = !versions.length && server.some(l => /^recv pid=\d+ server\/discover/.test(l));
            const ping = (label: string) => {
                // The SDK refuses ping on a 2026-07-28 connection; "Not connected": a client that opens a session per
                // call closed it before the idle ping went out. Neither is a missing answer.
                const lines = server.filter(l => l.startsWith(`ping ${label} `) && !/not supported by the negotiated protocol|Not connected/.test(l));
                // A 2025 session with no idle ping line at all: the stdio server exited on EOF before its timer fired.
                const closed = server.some(l => l.startsWith(`ping ${label} `) && /Not connected/.test(l)) || (label === 'idle' && versions.length > 0);
                if (!lines.length) return closed ? 'session closed first' : 'not sent';
                // On HTTP the idle ping goes over the GET stream, which a client MAY skip; the server then drops it.
                if (label === 'idle' && targetUrl && !server.some(l => / GET stream$/.test(l))) return 'no GET stream (allowed)';
                const ok = lines.map(l => /answered in (\d+) ms/.exec(l)?.[1]).filter(Boolean);
                if (ok.length === lines.length) return `answered in ${ok.join('/')} ms`;
                const err = lines.map(l => /failed after \d+ ms: (.*)$/.exec(l)?.[1]).find(Boolean)!;
                return /timed out|timeout/i.test(err) ? 'no answer in 5 s' : `error: ${err.slice(0, 80)}`;
            };
            const call = r.state === 'resolved' && /client answered ping|no ping answer/.test(JSON.stringify(r.value)) ? '' : `; ping_me call: ${describe(r)}`;
            const era = versions.length ? versions.join(',') : modern ? '2026-07-28 (no ping in spec)' : 'unknown';
            const outcome = `${describe(warm) === 'success' ? '' : `warmup ${describe(warm)}; `}in-request: ${ping('in-request')}; idle: ${ping('idle')}; era ${era}${call}`;
            return { ...base, outcome, durationMs: r.durationMs, detail: { warm, call: r, versions, server } };
        }
        if (scenario === 'taskreq') {
            // Run against server/tasks_server.py (SEAMS_TARGET_URL or SEAMS_SERVER): a tool with taskSupport "required".
            const r = await settle(client.call('task_required', { seconds: 1 }), Math.min(capMs, 30_000));
            const outcome = r.state === 'pending' ? 'hangs' : r.state === 'resolved' && /task finished/.test(JSON.stringify(r.value)) ? 'runs (task or sync)' : describe(r);
            return { ...base, outcome, durationMs: r.durationMs, detail: r };
        }
        if (scenario === 'mrtr') {
            // Same question as elicit, asked the 2026-07-28 way: the tool returns inputRequired and expects a retry.
            const r = await settle(client.call('ask_user_mrtr', {}), Math.min(capMs, 30_000));
            const text = JSON.stringify(r.state === 'resolved' ? r.value : r.state === 'rejected' ? r.error : '');
            const outcome = r.state === 'pending' ? 'hangs'
                : /user answered: [\w{}":]+/.exec(text)?.[0] ?? (/inputRequired|input_required|inputRequests/i.test(text) ? `raw inputRequired reaches the caller` : describe(r));
            return { ...base, outcome, durationMs: r.durationMs, detail: r };
        }
        if (scenario === 'elicit2' || scenario === 'elicit2legacy') return await runElicit2(client, base, eventLog, capMs);
        if (rootsDirs.length) return await runRoots(client, base, eventLog, rootsDirs, scenario !== 'rootsnone');
        if (/^sampling/.test(scenario)) return await runSampling(client, base, eventLog, scenario !== 'samplingnone');
        if (/^ressub/.test(scenario)) return await runResSub(client, base, eventLog, /none/.test(scenario));
        if (/^logging/.test(scenario)) return await runLogging(client, base, eventLog, scenario !== 'loggingnone', env => make({ SEAMS_EVENT_LOG: eventLog, ...timeoutEnv, ...env }, targetUrl ? { url: targetUrl } : undefined));
        if (/^completion/.test(scenario)) return await runCompletion(client, base, eventLog);
        if (scenario === 'resblob') return await runResBlob(client, base, eventLog, capMs);
        if (scenario === 'promptget') return await runPromptGet(client, base, eventLog, capMs);
        if (scenario === 'futureblock') return await runFutureBlock(client, base, capMs);
        if (scenario === 'toolmeta') return await runToolMeta(client, base, eventLog, capMs);
        if (/^srvcancel/.test(scenario)) return await runSrvCancel(client, base, eventLog, stderrFile);
        if (scenario === 'elicit') {
            const r = await settle(client.call('ask_user', {}), Math.min(capMs, 30_000));
            const text = JSON.stringify(r.state === 'resolved' ? r.value : r.state === 'rejected' ? r.error : '');
            const outcome = r.state === 'pending' ? 'hangs (no answer to elicitation)'
                : /user answered: (\w+)/.exec(text)?.[0] ?? (/does not support|not supported|elicitation failed/i.test(text) ? 'declined: not supported' : describe(r));
            return { ...base, outcome, durationMs: r.durationMs, detail: r };
        }
        throw new Error(`unknown scenario: ${scenario} (${SCENARIOS.join(', ')})`);
    } finally {
        await settle(client.close(), 15_000);
        delete process.env.SEAMS_HANDLER_LOG;
    }
}

export const SCENARIOS = ['errors', 'cancel', 'hang', 'big', 'exit', 'restart', 'parallel', 'long', 'session', 'struct', 'elicit', 'future', 'mrtr', 'paging'];
// Names used in the hunt rotation (config/hunt.txt in the ops repo).
export const ALIASES: Record<string, string> = { timeout: 'hang', crash: 'exit' };

type Row = Result | { client: string; scenario: string; outcome: 'runner error'; error: string };
const key = (r: { client: string; scenario: string }) => `${r.client}|${r.scenario}`;

// Timings jitter between runs ("40 MB in 6534 ms" vs "6331 ms"); only a 1.5x move counts as a change.
export function sameOutcome(a: string, b: string) {
    const ms = (s: string) => Number(/(\d+) ms/.exec(s)?.[1]);
    if (a.replace(/\d+ ms/g, '') !== b.replace(/\d+ ms/g, '')) return false;
    const [x, y] = [ms(a), ms(b)];
    return !(x && y) || Math.max(x, y) / Math.min(x, y) < 1.5;
}

// Run every client against every scenario; compare with a previous run and report what changed or failed.
export async function runMatrix(clients: string[], scenarios: string[], prev: Row[] = [], capMs = 75_000) {
    const rows: Row[] = [];
    for (const client of clients)
        for (const scenario of scenarios) {
            try {
                const t0 = Date.now();
                rows.push(await runScenario(client, scenario, capMs));
                if (process.env.SEAMS_DEBUG) console.error(`[matrix] ${client} ${scenario}: ${Date.now() - t0} ms`);
            } catch (error) {
                rows.push({ client, scenario, outcome: 'runner error', error: error instanceof Error ? error.message : String(error) });
            }
        }
    const before = new Map(prev.map(r => [key(r), r.outcome]));
    const changed = rows.filter(r => before.has(key(r)) && !sameOutcome(before.get(key(r))!, r.outcome)).map(r => ({ cell: key(r), from: before.get(key(r)), to: r.outcome }));
    const added = rows.filter(r => !before.has(key(r))).map(r => ({ cell: key(r), outcome: r.outcome }));
    const failed = rows.filter(r => r.outcome === 'runner error').map(r => ({ cell: key(r), error: (r as { error: string }).error }));
    return { rows, changed, added, failed };
}

const flag = (name: string) => {
    const i = process.argv.indexOf(`--${name}`);
    return i > 0 ? process.argv[i + 1] : undefined;
};

if (process.argv[1] && import.meta.filename === path.resolve(process.argv[1])) {
    const [command] = process.argv.slice(2);
    const capMs = Number(flag('cap-ms') ?? 75_000);
    if (command === 'matrix') {
        const clients = flag('clients')?.split(',') ?? Object.keys(CLIENTS);
        const scenarios = (flag('scenarios')?.split(',') ?? SCENARIOS).map(s => ALIASES[s] ?? s);
        const prevFile = flag('prev');
        const prev = prevFile && existsSync(prevFile) ? readFileSync(prevFile, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
        const { rows, changed, added, failed } = await runMatrix(clients, scenarios, prev, capMs);
        const out = flag('out');
        if (out) writeFileSync(out, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
        console.log(JSON.stringify({ cells: rows.length, changed, added, failed, ...(out ? {} : { rows }) }, null, 2));
        process.exit(0);
    }
    const client = flag('client');
    const scenario = flag('scenario');
    if (command !== 'run' || !client || !scenario) {
        console.error(`Usage: seams-lab run --client <${Object.keys(CLIENTS).join('|')}> --scenario <${SCENARIOS.join('|')}> [--cap-ms N]\n       seams-lab matrix [--clients a,b] [--scenarios x,y] [--out file.jsonl] [--prev file.jsonl]`);
        process.exit(2);
    }
    const result = await runScenario(client, ALIASES[scenario] ?? scenario, capMs);
    console.log(JSON.stringify(result, null, 2));
    process.exit(0);
}
