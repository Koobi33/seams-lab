// The stdio server dies, then the agent makes 5 tool calls at once (Mastra runs up to 10 in parallel).
// Expected: one shared reconnect, all 5 calls succeed. Actual: 4 fail with "Not connected".
import { MCPClient } from '@mastra/mcp';

const mcp = new MCPClient({ servers: { s: { command: 'node_modules/.bin/tsx', args: ['server.ts'] } } });
const tools: any = await mcp.listTools();

await tools.s_echo.execute({ text: 'warm-up' }, {});
await tools.s_crash.execute({}, {}).catch((e: any) => console.log('crash call:', e.id));

const results = await Promise.allSettled(Array.from({ length: 5 }, (_, i) => tools.s_echo.execute({ text: `call ${i}` }, {})));
results.forEach((r, i) => console.log(i, r.status, r.status === 'rejected' ? r.reason?.message : ''));

const next = await tools.s_echo.execute({ text: 'after' }, {}).then(() => 'ok', (e: any) => 'failed: ' + e.message);
console.log('next sequential call:', next);
await mcp.disconnect();
process.exit(0);
