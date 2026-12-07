// Calls `closeout` and watches what the client does after the server closes stdout.
// MCP_V1=1 uses @modelcontextprotocol/sdk (v1) instead of @modelcontextprotocol/client (v2).
// TS_SDK_CLIENT=/path/to/typescript-sdk/packages/client uses a local build of main.
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const WAIT_MS = Number(process.env.WAIT_MS ?? 10_000);
const t0 = Date.now();
const log = s => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${s}`);

let Client, StdioClientTransport;
if (process.env.MCP_V1) {
    ({ Client } = await import('@modelcontextprotocol/sdk/client/index.js'));
    ({ StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js'));
} else {
    const local = f => pathToFileURL(path.join(process.env.TS_SDK_CLIENT, 'dist', f)).href;
    ({ Client } = await import(process.env.TS_SDK_CLIENT ? local('index.mjs') : '@modelcontextprotocol/client'));
    ({ StdioClientTransport } = await import(process.env.TS_SDK_CLIENT ? local('stdio.mjs') : '@modelcontextprotocol/client/stdio'));
}

const pidfile = path.join(tmpdir(), `closeout-${process.pid}.pid`);
const transport = new StdioClientTransport({ command: process.execPath, args: [new URL('server.mjs', import.meta.url).pathname, pidfile] });
const client = new Client({ name: 'repro', version: '1.0.0' });
let closed = false;
client.onclose = () => { closed = true; log('client.onclose called'); };
await client.connect(transport);
const pid = Number(readFileSync(pidfile, 'utf8'));
log(`connected, server pid ${pid}`);

const call = client.callTool({ name: 'closeout', arguments: {} }).then(
    r => `resolved ${JSON.stringify(r)}`,
    e => `rejected: ${e.message}`
);
const outcome = await Promise.race([call, new Promise(r => setTimeout(r, WAIT_MS, `no answer after ${WAIT_MS / 1000} s`))]);
log(`tools/call closeout: ${outcome}`);
let alive = true;
try { process.kill(pid, 0); } catch { alive = false; }
log(`onclose called: ${closed}; server process alive: ${alive}`);
await client.close();
try { process.kill(pid, 'SIGKILL'); } catch {}
process.exit(0);
