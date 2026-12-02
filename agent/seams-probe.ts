// Probe: seams scenarios against the MCP server without a model. Usage: tsx agent/seams-probe.ts <scenario> [--http URL]
// Scenarios: errors | big | parallel | exit | hang
import { createMCPClient } from '@ai-sdk/mcp';
import { Experimental_StdioMCPTransport } from '@ai-sdk/mcp/mcp-stdio';

const [scenario] = process.argv.slice(2);
const i = process.argv.indexOf('--http');
const mcp = await createMCPClient({
    transport: i > 0 ? { type: 'http', url: process.argv[i + 1] } : new Experimental_StdioMCPTransport({ command: 'npx', args: ['tsx', 'server/server.ts'] }),
    onUncaughtError: e => console.log('[uncaught]', String(e))
});
const tools = await mcp.tools();
const call = (name: string, input: unknown, signal?: AbortSignal) =>
    tools[name].execute!(input, { toolCallId: `${name}-${Math.random()}`, messages: [], abortSignal: signal });
const timed = async (label: string, p: Promise<unknown>, limitMs = 15000) => {
    const t0 = Date.now();
    const timeout = new Promise(r => setTimeout(() => r('__TIMEOUT__'), limitMs));
    try {
        const r = await Promise.race([p, timeout]);
        const s = JSON.stringify(r);
        console.log(`${label}: ${r === '__TIMEOUT__' ? `still pending after ${limitMs}ms` : `resolved in ${Date.now() - t0}ms, ${s.length} chars: ${s.slice(0, 200)}`}`);
    } catch (e) {
        console.log(`${label}: rejected in ${Date.now() - t0}ms: ${String(e)}`);
    }
};

if (scenario === 'errors') {
    await timed('throw', call('fail', { mode: 'throw' }));
    await timed('isError', call('fail', { mode: 'isError' }));
    await timed('bad input', call('fail', { mode: 'nope' }));
    await timed('unknown path', call('read_file', { path: 'missing.txt' }));
    await timed('escape', call('read_file', { path: '../package.json' }));
} else if (scenario === 'big') {
    for (const mb of [1, 10, 50]) await timed(`${mb}MB`, call('big_output', { bytes: mb * 1024 * 1024 }).then(r => (r as any).content[0].text.length), 60000);
} else if (scenario === 'parallel') {
    const n = 50;
    const rs = await Promise.allSettled(Array.from({ length: n }, (_, k) => call('big_output', { bytes: 1000 + k })));
    const lens = rs.map(r => (r.status === 'fulfilled' ? (r.value as any).content[0].text.length : `ERR ${r.reason}`));
    const wrong = lens.filter((l, k) => l !== 1000 + k);
    console.log(`parallel ${n}: ${wrong.length} wrong/failed`, wrong.slice(0, 5));
} else if (scenario === 'exit') {
    await timed('exit mid-call', call('fail', { mode: 'exit' }));
    await timed('call after exit', call('read_file', { path: 'release.md' }), 5000);
} else if (scenario === 'hang') {
    await timed('hang (no abort)', call('fail', { mode: 'hang' }), 10000);
}
await mcp.close().catch(e => console.log('close:', String(e)));
process.exit(0);
