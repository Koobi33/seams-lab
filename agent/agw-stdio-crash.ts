// Probe: a stdio target behind agentgateway exits mid-call; later calls in the same and a new session.
// Needs agentgateway with agw/config.yaml on 3400 (and ht on 3401). Usage: tsx agent/agw-stdio-crash.ts
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const connect = async () => {
    const c = new Client({ name: 'probe', version: '0.1.0' });
    await c.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:3400/mcp')));
    return c;
};
const call = async (c: Client, label: string, name: string, args: Record<string, unknown>) => {
    const t0 = Date.now();
    try {
        await c.callTool({ name, arguments: args });
        console.log(`${label}: ok`);
    } catch (e) {
        console.log(`${label}: rejected in ${Date.now() - t0}ms: ${String(e).slice(0, 160)}`);
    }
};
const client = await connect();
await call(client, '1', 'st_fail', { mode: 'exit' });
await call(client, '2', 'st_read_file', { path: 'docs/faq.md' });
await new Promise(r => setTimeout(r, 3000));
await call(client, '3', 'st_read_file', { path: 'docs/faq.md' });
await call(client, '4', 'ht_read_file', { path: 'docs/faq.md' });
const fresh = await connect();
await call(fresh, '5', 'st_read_file', { path: 'docs/faq.md' });
await client.close();
await fresh.close();
process.exit(0);
