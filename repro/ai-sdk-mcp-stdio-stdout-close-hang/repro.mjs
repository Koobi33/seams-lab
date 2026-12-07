// @ai-sdk/mcp stdio transport: (1) a server that closes stdout leaves the tool call pending forever;
// (2) close() sends SIGTERM at once, never closes stdin first and never sends SIGKILL.
// npm install && node repro.mjs   (AI_SDK_MCP=/path/to/ai/packages/mcp to test a local build)
import { readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const base = process.env.AI_SDK_MCP;
const { createMCPClient } = await import(base ? `${base}/dist/index.js` : '@ai-sdk/mcp');
const { StdioMCPTransport } = await import(base ? `${base}/dist/mcp-stdio/index.js` : '@ai-sdk/mcp/mcp-stdio');

const WAIT_MS = Number(process.env.WAIT_MS ?? 10_000);
const server = new URL('server.mjs', import.meta.url).pathname;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

async function start(mode) {
    const log = path.join(tmpdir(), `ai-sdk-stdio-${process.pid}-${mode}.jsonl`);
    rmSync(log, { force: true });
    const mcp = await createMCPClient({ transport: new StdioMCPTransport({ command: process.execPath, args: [server, log, mode] }) });
    const events = () => readFileSync(log, 'utf8').trim().split('\n').map(l => JSON.parse(l));
    return { mcp, events, pid: events()[0].pid };
}

// 1. stdout closed, server still running.
{
    const { mcp, pid } = await start('plain');
    const t0 = Date.now();
    const call = mcp.callTool({ name: 'closeout', args: {} }).then(r => `resolved ${JSON.stringify(r)}`, e => `rejected: ${e.message}`);
    const outcome = await Promise.race([call, sleep(WAIT_MS).then(() => `still pending after ${WAIT_MS / 1000} s`)]);
    console.log(`1. callTool(closeout) after the server closed stdout: ${outcome} (${Date.now() - t0} ms); server alive: ${alive(pid)}`);
    await mcp.close();
    await sleep(500);
}

// 2. close() on a server that ignores stdin EOF and SIGTERM.
{
    const { mcp, events, pid } = await start('stubborn');
    const t0 = Date.now();
    await mcp.close();
    console.log(`2. close() returned in ${Date.now() - t0} ms`);
    await sleep(5000);
    const seen = events().filter(e => e.note !== 'start').map(e => `${e.note} +${e.t - t0} ms`);
    console.log(`   server saw: ${seen.join(', ') || 'nothing'}; 5 s after close(): server alive: ${alive(pid)}`);
    if (alive(pid)) process.kill(pid, 'SIGKILL');
}
process.exit(0);
