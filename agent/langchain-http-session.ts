// Probe: Streamable HTTP session loss in @langchain/mcp-adapters. The server restarts (new process, old
// session id unknown → 404), then the same tools are called again. Usage: tsx agent/langchain-http-session.ts
import { spawn, type ChildProcess } from 'node:child_process';
import { MultiServerMCPClient } from '@langchain/mcp-adapters';

const PORT = 3360;
const start = (): Promise<ChildProcess> =>
    new Promise(resolve => {
        const p = spawn('node_modules/.bin/tsx', ['server/server.ts', '--http', '--port', String(PORT)], { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
        p.stderr!.on('data', d => String(d).includes('listening') && resolve(p));
    });
// Kill the whole process group: tsx runs the server in a child node process.
const stop = (p: ChildProcess) => new Promise(r => { p.once('exit', r); process.kill(-p.pid!, 'SIGKILL'); });

let server = await start();
const client = new MultiServerMCPClient({ mcpServers: { lab: { transport: 'http', url: `http://127.0.0.1:${PORT}/mcp` } } });
const tools = Object.fromEntries((await client.getTools()).map(t => [t.name.replace(/^lab_/, ''), t]));
const read = (label: string, t = tools) =>
    t.read_file
        .invoke({ type: 'tool_call', id: label, name: t.read_file.name, args: { path: 'docs/faq.md' } })
        .then((r: any) => console.log(`${label}: ${r.status ?? 'ok'} ${String(r.content).slice(0, 40)}`))
        .catch(e => console.log(`${label}: rejected: ${String(e).slice(0, 200)}`));

await read('before restart');
await stop(server);
await read('server down');
server = await start();
await read('after restart #1');
await read('after restart #2');
const fresh = Object.fromEntries((await client.getTools()).map(t => [t.name.replace(/^lab_/, ''), t]));
await read('fresh getTools()', fresh);
await client.close().catch(() => {});
await stop(server);
process.exit(0);
