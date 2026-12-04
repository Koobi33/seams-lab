// n8n @n8n/agents McpConnection: callTool sets resetTimeoutOnProgress, but without onprogress the SDK
// never sends a progressToken, so the server can't report progress and a long call dies at the 60 s default.
// Usage: N8N_AGENTS=<path to @n8n/agents/dist> npx tsx probes/n8n-progress.ts [seconds]
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const { McpConnection } = await import(path.join(process.env.N8N_AGENTS!, 'runtime/mcp/mcp-connection.js'));
const seconds = Number(process.argv[2] ?? 70);
const conn = new McpConnection({ name: 'lab', command: 'npx', args: ['tsx', path.join(ROOT, 'server/server.ts')] });
await conn.connect();
const t0 = Date.now();
await conn.callTool('slow_progress', { seconds }).then(
    (r: any) => console.log(`resolved after ${Date.now() - t0} ms: ${JSON.stringify(r.content).slice(0, 80)}`),
    (e: any) => console.log(`rejected after ${Date.now() - t0} ms: ${String(e?.message ?? e).slice(0, 120)}`)
);
await conn.disconnect();
process.exit(0);
