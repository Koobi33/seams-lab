// Probe: seams scenarios against @langchain/mcp-adapters (MCP SDK v1 client underneath). No model.
// Usage: tsx agent/langchain-probe.ts <errors|exit|hang|cancel|big|parallel> [--http URL]
import { MultiServerMCPClient } from '@langchain/mcp-adapters';

const [scenario] = process.argv.slice(2);
const i = process.argv.indexOf('--http');
const client = new MultiServerMCPClient({
    mcpServers: {
        lab: i > 0 ? { transport: 'http', url: process.argv[i + 1] } : { transport: 'stdio', command: 'npx', args: ['tsx', 'server/server.ts'], ...(process.env.SEAMS_RESTART && { restart: { enabled: true, maxAttempts: 3, delayMs: 200 } }) }
    }
});
const tools = Object.fromEntries((await client.getTools()).map(t => [t.name.replace(/^lab_/, ''), t]));
const call = (name: string, args: unknown, extra: Record<string, unknown> = {}) =>
    tools[name].invoke({ type: 'tool_call', id: `tc-${name}`, name: tools[name].name, args }, extra as never);
const timed = async (label: string, p: Promise<unknown>, limitMs = 15000) => {
    const t0 = Date.now();
    const timeout = new Promise(r => setTimeout(() => r('__TIMEOUT__'), limitMs));
    try {
        const r: any = await Promise.race([p, timeout]);
        if (r === '__TIMEOUT__') return console.log(`${label}: still pending after ${limitMs}ms`);
        const s = JSON.stringify(r?.status ? { status: r.status, content: r.content } : r);
        console.log(`${label}: resolved in ${Date.now() - t0}ms: ${s.slice(0, 160)}`);
    } catch (e) {
        console.log(`${label}: rejected in ${Date.now() - t0}ms: ${String(e).slice(0, 160)}`);
    }
};
console.log('tools:', Object.keys(tools).join(', '));

if (scenario === 'errors') {
    await timed('throw', call('fail', { mode: 'throw' }));
    await timed('isError', call('fail', { mode: 'isError' }));
    await timed('bad input', call('fail', { mode: 'nope' }));
} else if (scenario === 'exit') {
    await timed('exit mid-call', call('fail', { mode: 'exit' }));
    await timed('call after exit', call('read_file', { path: 'docs/faq.md' }), 8000);
    await new Promise(r => setTimeout(r, 3000));
    await timed('call 3s later', call('read_file', { path: 'docs/faq.md' }), 8000);
    const fresh = Object.fromEntries((await client.getTools()).map(t => [t.name.replace(/^lab_/, ''), t]));
    await timed('fresh getTools() after restart', fresh.read_file.invoke({ type: 'tool_call', id: 'tc-fresh', name: fresh.read_file.name, args: { path: 'docs/faq.md' } }).then((r: any) => r.status ?? 'ok'), 8000);
} else if (scenario === 'hang') {
    await timed('hang (default timeout?)', call('fail', { mode: 'hang' }), 70000);
} else if (scenario === 'cancel') {
    const ac = new AbortController();
    setTimeout(() => ac.abort('probe abort'), 2500);
    await timed('abort at 2.5s', call('slow_task', { seconds: 6 }, { signal: ac.signal }));
    await new Promise(r => setTimeout(r, 5000)); // let the server log finish or cancellation
} else if (scenario === 'big') {
    for (const mb of [1, 10, 20]) await timed(`${mb}MB`, call('big_output', { bytes: mb * 1048576 }).then((r: any) => String(r.content?.[0]?.text ?? r.content).length), 60000);
} else if (scenario === 'parallel') {
    const rs = await Promise.allSettled(Array.from({ length: 50 }, (_, k) => call('big_output', { bytes: 1000 + k })));
    const lens = rs.map(r => (r.status === 'fulfilled' ? String((r.value as any).content?.[0]?.text ?? (r.value as any).content).length : `ERR ${r.reason}`));
    console.log(`parallel 50: ${lens.filter((l, k) => l !== 1000 + k).length} wrong/failed`, lens.filter((l, k) => l !== 1000 + k).slice(0, 3));
}
await client.close().catch(e => console.log('close:', String(e)));
process.exit(0);
