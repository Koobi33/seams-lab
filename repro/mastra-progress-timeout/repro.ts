// With enableProgressTracking the server reports progress every second, yet the call still fails
// at the 60 s request timeout and the server is told to stop.
import { MCPClient } from '@mastra/mcp';

const mcp = new MCPClient({
  servers: { s: { command: 'node_modules/.bin/tsx', args: ['server.ts'], enableProgressTracking: true } },
});
const tools: any = await mcp.listTools();
const t0 = Date.now();
try {
  const r = await tools.s_slow_job.execute({ seconds: 70 }, { runId: 'run-1' });
  console.log(`completed after ${Math.round((Date.now() - t0) / 1000)} s:`, JSON.stringify(r.content ?? r).slice(0, 80));
} catch (e: any) {
  console.log(`failed after ${Math.round((Date.now() - t0) / 1000)} s: ${e?.message ?? e}`);
}
await mcp.disconnect();
process.exit(0);
