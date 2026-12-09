// openai-agents-js 0.23.1: the Streamable HTTP server restarts and answers 404 for the old session id
// (spec 2025-11-25 basic/transports: the client MUST start a new session). Raw errors from MCPServerStreamableHttp.callTool.
// Run: npx tsx probes/openai-agents-js/session404.ts
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { MCPServerStreamableHttp } from '@openai/agents';
const ROOT = path.resolve(import.meta.dirname, '../..');
const port = 41999;
const start = () => new Promise<ChildProcess>(res => {
    const p = spawn(path.join(ROOT, 'node_modules/.bin/tsx'), [path.join(ROOT, 'server/server-v1.ts'), '--port', String(port)], { stdio: ['ignore', 'ignore', 'pipe'], detached: true });
    p.stderr!.on('data', d => String(d).includes('listening') && res(p));
});
const stop = (p: ChildProcess) => new Promise(r => (p.once('exit', r), process.kill(-p.pid!, 'SIGKILL')));
let srv = await start();
const mcp = new MCPServerStreamableHttp({ name: 'lab', url: `http://127.0.0.1:${port}/mcp` });
await mcp.connect();
const call = async (label: string) => {
    try { console.log(label, 'ok', JSON.stringify(await mcp.callTool('echo', { text: label }))); }
    catch (e: any) { console.log(label, 'threw', e?.constructor?.name, String(e).slice(0, 200), e?.code ?? '', e?.cause ? `cause: ${String(e.cause).slice(0, 160)}` : ''); }
};
await call('before');
await stop(srv); srv = await start();
await call('after-0');
await call('after-1');
await mcp.close().catch(() => {});
await stop(srv);
process.exit(0);
