// Probe: session loss against a stateful (2025-era) server. Server restarts → old session id gets 404.
// Spec: on 404 for a session id the client MUST start a new session (initialize again).
// Usage: tsx agent/langchain-http-session-v1.ts
import { spawn, type ChildProcess } from 'node:child_process';
import { MultiServerMCPClient } from '@langchain/mcp-adapters';

const PORT = 3370;
const log: string[] = [];
const start = (): Promise<ChildProcess> =>
    new Promise(resolve => {
        const p = spawn('node_modules/.bin/tsx', ['server/server-v1.ts', '--port', String(PORT)], { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
        p.stderr!.on('data', d => {
            for (const l of String(d).trim().split('\n')) log.push(l);
            if (String(d).includes('listening')) resolve(p);
        });
    });
// Kill the whole process group: tsx runs the server in a child node process.
const stop = (p: ChildProcess) => new Promise(r => { p.once('exit', r); process.kill(-p.pid!, 'SIGKILL'); });

let server = await start();
const client = new MultiServerMCPClient({ mcpServers: { v1: { transport: 'http', url: `http://127.0.0.1:${PORT}/mcp` } } });
const tools = await client.getTools();
const echo = tools.find(t => t.name.endsWith('echo'))!;
const call = (label: string, t = echo) =>
    t.invoke({ type: 'tool_call', id: label, name: t.name, args: { text: label } })
        .then((r: any) => console.log(`${label}: ${r.status ?? 'ok'} ${String(r.content).slice(0, 40)}`))
        .catch(e => console.log(`${label}: rejected: ${String(e).slice(0, 220)}`));

await call('before restart');
await stop(server);
server = await start();
await call('after restart #1');
await call('after restart #2');
const fresh = (await client.getTools()).find(t => t.name.endsWith('echo'))!;
await call('fresh getTools()', fresh);
await call('old tool after fresh getTools()');
console.log('--- server log:\n' + log.filter(l => !l.includes('listening')).join('\n'));
await client.close().catch(() => {});
await stop(server);
process.exit(0);
