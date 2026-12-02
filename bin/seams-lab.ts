#!/usr/bin/env -S npx tsx
// Run one failure scenario against one MCP client and print the result as JSON.
// Usage: seams-lab run --client <ai-sdk|langchain|mcp-sdk> --scenario <errors|cancel|hang|big|exit> [--cap-ms N]
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

export type CallOptions = { signal?: AbortSignal };
export type Client = {
    version: string;
    call(name: string, args: Record<string, unknown>, options?: CallOptions): Promise<unknown>;
    close(): Promise<void>;
};
export type Result = {
    client: string;
    clientVersion: string;
    scenario: string;
    transport: 'stdio';
    outcome: string;
    durationMs: number;
    detail: unknown;
};

const ROOT = path.resolve(import.meta.dirname, '..');
const SERVER = { command: 'npx', args: ['tsx', path.join(ROOT, 'server/server.ts')] };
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

export const CLIENTS: Record<string, (env: Record<string, string>) => Promise<Client>> = {
    'ai-sdk': async env => {
        const { createMCPClient } = await import('@ai-sdk/mcp');
        const stdio = await import('@ai-sdk/mcp/mcp-stdio');
        // 1.x only exports the Experimental_ name.
        const StdioMCPTransport = (stdio as Record<string, unknown>).StdioMCPTransport as typeof stdio.Experimental_StdioMCPTransport ?? stdio.Experimental_StdioMCPTransport;
        const mcp = await createMCPClient({ transport: new StdioMCPTransport({ ...SERVER, env: { ...process.env, ...env } as Record<string, string>, stderr: 'ignore' }) });
        const tools = await mcp.tools();
        return {
            version: versionOf('@ai-sdk/mcp'),
            call: (name, args, options) => tools[name].execute!(args, { toolCallId: name, messages: [], abortSignal: options?.signal } as never),
            close: () => mcp.close()
        };
    },
    langchain: async env => {
        const { MultiServerMCPClient } = await import('@langchain/mcp-adapters');
        const client = new MultiServerMCPClient({ mcpServers: { lab: { transport: 'stdio', ...SERVER, env: { ...process.env, ...env } as Record<string, string>, stderr: 'ignore' } } });
        const tools = Object.fromEntries((await client.getTools()).map(t => [t.name.replace(/^lab__?/, ''), t]));
        return {
            version: versionOf('@langchain/mcp-adapters'),
            call: (name, args, options) =>
                tools[name].invoke({ type: 'tool_call', id: `tc-${name}`, name: tools[name].name, args }, { signal: options?.signal } as never),
            close: () => client.close()
        };
    },
    'mcp-sdk': async env => {
        const { Client: McpClient } = await import('@modelcontextprotocol/client');
        const { StdioClientTransport } = await import('@modelcontextprotocol/client/stdio');
        const client = new McpClient({ name: 'seams-lab', version: '0.1.0' });
        await client.connect(new StdioClientTransport({ ...SERVER, env: { ...process.env, ...env } as Record<string, string>, stderr: 'ignore' }));
        return {
            version: versionOf('@modelcontextprotocol/client'),
            call: (name, args, options) => client.callTool({ name, arguments: args }, { signal: options?.signal }),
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

export async function runScenario(clientName: string, scenario: string, capMs = 75_000): Promise<Result> {
    const make = CLIENTS[clientName];
    if (!make) throw new Error(`unknown client: ${clientName} (${Object.keys(CLIENTS).join(', ')})`);
    const eventLog = path.join(mkdtempSync(path.join(tmpdir(), 'seams-')), 'events.log');
    const client = await make({ SEAMS_EVENT_LOG: eventLog });
    const base = { client: clientName, clientVersion: client.version, scenario, transport: 'stdio' as const };
    try {
        if (scenario === 'errors') {
            const r = await settle(client.call('fail', { mode: 'isError' }), capMs);
            const outcome = r.state === 'rejected' ? 'thrown error' : r.state === 'pending' ? 'pending' : errorShape(r.value);
            return { ...base, outcome, durationMs: r.durationMs, detail: r };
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
            const stopped = server.some(l => l.includes('cancelled'));
            return { ...base, outcome: stopped ? 'server stopped' : 'server ran to the end', durationMs: r.durationMs, detail: { client: r, server } };
        }
        if (scenario === 'big') {
            const bytes = 40 * 1024 * 1024;
            const r = await settle(client.call('big_output', { bytes }), capMs);
            return { ...base, outcome: r.state === 'resolved' ? `40 MB in ${r.durationMs} ms` : r.state, durationMs: r.durationMs, detail: { state: r.state, ...(r.state === 'rejected' && { error: r.error }) } };
        }
        if (scenario === 'exit') {
            const r = await settle(client.call('fail', { mode: 'exit' }), Math.min(capMs, 15_000));
            return { ...base, outcome: r.state === 'rejected' ? 'rejected' : r.state, durationMs: r.durationMs, detail: r };
        }
        throw new Error(`unknown scenario: ${scenario} (errors, cancel, hang, big, exit)`);
    } finally {
        await client.close().catch(() => {});
    }
}

const flag = (name: string) => {
    const i = process.argv.indexOf(`--${name}`);
    return i > 0 ? process.argv[i + 1] : undefined;
};

if (process.argv[1] && import.meta.filename === path.resolve(process.argv[1])) {
    const [command] = process.argv.slice(2);
    const client = flag('client');
    const scenario = flag('scenario');
    if (command !== 'run' || !client || !scenario) {
        console.error('Usage: seams-lab run --client <ai-sdk|langchain|mcp-sdk> --scenario <errors|cancel|hang|big|exit> [--cap-ms N]');
        process.exit(2);
    }
    const result = await runScenario(client, scenario, Number(flag('cap-ms') ?? 75_000));
    console.log(JSON.stringify(result, null, 2));
    process.exit(0);
}
