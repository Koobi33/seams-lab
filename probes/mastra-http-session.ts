// Mastra MCPClient with a Streamable HTTP server that keeps sessions: the server restarts and the old
// session id gets 404. Spec: on 404 for a session id the client MUST start a new session.
// Usage: npx tsx probes/mastra-http-session.ts
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { MCPClient } from '@mastra/mcp';

const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = 3392;
const log: string[] = [];
const start = (): Promise<ChildProcess> =>
    new Promise(resolve => {
        const p = spawn(`${ROOT}/node_modules/.bin/tsx`, ['server/server-v1.ts', '--port', String(PORT)], { cwd: ROOT, stdio: ['ignore', 'ignore', 'pipe'], detached: true });
        p.stderr!.on('data', d => {
            for (const l of String(d).trim().split('\n')) log.push(l);
            if (String(d).includes('listening')) resolve(p);
        });
    });
const stop = (p: ChildProcess) => new Promise(r => { p.once('exit', r); process.kill(-p.pid!, 'SIGKILL'); });

let server = await start();
const mcp = new MCPClient({ id: `s${Date.now()}`, servers: { lab: { url: new URL(`http://127.0.0.1:${PORT}/mcp`) } } });
const tools: any = await mcp.listTools();
const call = async (label: string) => {
    const r = await tools.lab_echo.execute({ text: label }, {}).then((v: any) => `ok ${JSON.stringify(v).slice(0, 60)}`, (e: any) => `rejected: ${String(e?.message ?? e).slice(0, 160)}`);
    console.log(`${label}: ${r}`);
};
await call('before restart');
await stop(server);
server = await start();
await call('after restart #1');
await call('after restart #2');
console.log('--- server log:\n' + log.filter(l => !l.includes('listening')).join('\n'));
await mcp.disconnect().catch(() => {});
await stop(server);
process.exit(0);
