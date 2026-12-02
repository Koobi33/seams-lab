// Probe: seams scenarios through agentgateway (agw/config.yaml: stdio target "st", HTTP target "ht").
// Client: official MCP TS SDK v2. Usage: tsx agent/agw-probe.ts <list|errors|big|parallel|exit|hang|cancel> [st|ht]
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const [scenario, target = 'st'] = process.argv.slice(2);
const client = new Client({ name: 'seams-agw-probe', version: '0.1.0' });
await client.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:3400/mcp')));
const tool = (name: string) => `${target}_${name}`;
const call = (name: string, args: Record<string, unknown>, options: Record<string, unknown> = {}) =>
    client.callTool({ name: tool(name), arguments: args }, options);
const timed = async (label: string, p: Promise<unknown>, limitMs = 20000) => {
    const t0 = Date.now();
    const timeout = new Promise(r => setTimeout(() => r('__TIMEOUT__'), limitMs));
    try {
        const r: any = await Promise.race([p, timeout]);
        if (r === '__TIMEOUT__') return console.log(`${label}: still pending after ${limitMs}ms`);
        const text = r?.content?.[0]?.text;
        console.log(`${label}: resolved in ${Date.now() - t0}ms isError=${r?.isError ?? false} ${typeof text === 'string' ? `text(${text.length}): ${text.slice(0, 80)}` : JSON.stringify(r).slice(0, 160)}`);
    } catch (e) {
        console.log(`${label}: rejected in ${Date.now() - t0}ms: ${String(e).slice(0, 220)}`);
    }
};

if (scenario === 'list') {
    const { tools } = await client.listTools();
    console.log(tools.map(t => t.name).join(', '));
} else if (scenario === 'errors') {
    await timed('throw', call('fail', { mode: 'throw' }));
    await timed('isError', call('fail', { mode: 'isError' }));
    await timed('bad input', call('fail', { mode: 'nope' }));
    await timed('structured only', call('weather_struct_only', { city: 'Oslo' }));
} else if (scenario === 'big') {
    for (const mb of [1, 10, 20, 50]) await timed(`${mb}MB`, call('big_output', { bytes: mb * 1048576 }), 60000);
} else if (scenario === 'parallel') {
    const rs = await Promise.allSettled(Array.from({ length: 50 }, (_, k) => call('big_output', { bytes: 1000 + k })));
    const wrong = rs.map((r, k) => (r.status === 'fulfilled' ? ((r.value as any).content[0].text.length === 1000 + k ? null : `len ${(r.value as any).content[0].text.length}`) : `ERR ${String(r.reason).slice(0, 80)}`)).filter(Boolean);
    console.log(`parallel 50: ${wrong.length} wrong/failed`, wrong.slice(0, 3));
} else if (scenario === 'exit') {
    await timed('exit mid-call', call('fail', { mode: 'exit' }));
    await timed('call right after', call('read_file', { path: 'docs/faq.md' }), 10000);
    await new Promise(r => setTimeout(r, 3000));
    await timed('call 3s later', call('read_file', { path: 'docs/faq.md' }), 10000);
} else if (scenario === 'hang') {
    await timed('hang, client timeout 5s', call('fail', { mode: 'hang' }, { timeout: 5000 }), 15000);
    await timed('call after hang', call('read_file', { path: 'docs/faq.md' }), 10000);
} else if (scenario === 'cancel') {
    const ac = new AbortController();
    setTimeout(() => ac.abort('probe abort'), 2500);
    await timed('abort at 2.5s', call('slow_task', { seconds: 6 }, { signal: ac.signal }));
    await new Promise(r => setTimeout(r, 5000));
}
await client.close().catch(() => {});
process.exit(0);
