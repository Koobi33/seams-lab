// Probe: a stateful (session) upstream behind agentgateway restarts; what happens to the client's session?
// Needs: server/server-v1.ts on 3402 and agentgateway with agw/config.yaml on 3400. Usage: tsx agent/agw-upstream-restart.ts
import { spawn } from 'node:child_process';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const connect = async () => {
    const c = new Client({ name: 'restart', version: '0.1.0' });
    await c.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:3400/mcp')));
    return c;
};
const call = (c: Client, label: string, name: string, args: Record<string, unknown>) =>
    c.callTool({ name, arguments: args }).then(() => console.log(`${label}: ok`)).catch(e => console.log(`${label}: rejected ${String(e).slice(0, 160)}`));

const client = await connect();
await call(client, 'v1 before restart', 'v1_echo', { text: 'x' });
spawn('sh', ['-c', 'pkill -f "server-v1.ts --port 3402"; sleep 1; node_modules/.bin/tsx server/server-v1.ts --port 3402 >> logs/v1.log 2>&1 &'], { stdio: 'ignore', detached: true }).unref();
await new Promise(r => setTimeout(r, 5000));
await call(client, 'same session: v1 after restart', 'v1_echo', { text: 'x' });
await call(client, 'same session: ht (other target)', 'ht_read_file', { path: 'docs/faq.md' });
await call(client, 'same session: st (other target)', 'st_read_file', { path: 'docs/faq.md' });
const fresh = await connect();
await call(fresh, 'new session: v1', 'v1_echo', { text: 'x' });
await client.close();
await fresh.close();
process.exit(0);
