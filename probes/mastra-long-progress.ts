import { MCPClient } from '@mastra/mcp';
const LAB = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const mcp = new MCPClient({ id: 'long' + Date.now(), servers: { lab: { command: 'npx', args: ['tsx', `${LAB}/server/server.ts`], enableProgressTracking: true } } });
let progress = 0;
await mcp.progress.onUpdate?.('lab', () => void progress++).catch?.(() => {});
const tools: any = await mcp.listTools();
const t0 = Date.now();
try {
  const r = await tools.lab_slow_progress.execute({ seconds: 70 }, { runId: 'run-1' });
  console.log('completed after', Date.now() - t0, 'ms', JSON.stringify(r).slice(0, 120));
} catch (e: any) {
  console.log('FAILED after', Date.now() - t0, 'ms:', String(e?.message ?? e).slice(0, 200));
}
console.log('progress events seen by client handler:', progress);
await mcp.disconnect(); process.exit(0);
