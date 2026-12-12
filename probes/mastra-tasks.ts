// Mastra MCPClient with `tasks: true` (SEP-2663) against server/tasks_server.py.
// Usage: npx tsx probes/mastra-tasks.ts <ok|abort|restart|required|fail>
import { MCPClient } from '@mastra/mcp';
import { spawn, type ChildProcess } from 'node:child_process';
import { openSync, readFileSync, writeFileSync } from 'node:fs';
const LAB = new URL('..', import.meta.url).pathname;
const PY = process.env.SEAMS_PY ?? `${LAB}.venv/bin/python`;
const LOG = `${LAB}tasks-server.log`;
const PORT = 4711;
const mode = process.argv[2] ?? 'ok';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
writeFileSync(LOG, '');
let srv: ChildProcess | undefined;
async function start() {
  const fd = openSync(LOG, 'a');
  srv = spawn(PY, [`${LAB}server/tasks_server.py`, '--http', String(PORT)], { stdio: ['ignore', fd, fd] });
  for (let i = 0; i < 60; i++) {
    try { await fetch(`http://127.0.0.1:${PORT}/mcp`); return; } catch { await sleep(300); }
  }
}
await start();
const mcp = new MCPClient({ id: 'tasks' + Date.now(), servers: { lab: { url: new URL(`http://127.0.0.1:${PORT}/mcp`), tasks: true } as any } });
const tools: any = await mcp.listTools();
const t0 = Date.now();
const el = () => ((Date.now() - t0) / 1000).toFixed(1) + 's';
const ac = new AbortController();
const name = mode === 'required' ? 'lab_task_required' : mode === 'fail' ? 'lab_fail_task' : 'lab_slow_task';
const call = tools[name].execute({ seconds: mode === 'required' || mode === 'fail' ? 2 : 10 }, { runId: 'r1', abortSignal: ac.signal });
if (mode === 'abort') setTimeout(() => { ac.abort(); console.log('aborted at', el()); }, 3000);
if (mode === 'restart') setTimeout(async () => { srv!.kill('SIGKILL'); await sleep(500); await start(); console.log('server restarted at', el()); }, 3000);
const outcome = await Promise.race([
  call.then((r: any) => `returned after ${el()}: ${JSON.stringify(r).slice(0, 300)}`, (e: any) => `failed after ${el()}: ${String(e?.message ?? e).slice(0, 300)}`),
  sleep(60_000).then(() => `still pending after ${el()}`),
]);
console.log(outcome);
await sleep(mode === 'abort' ? 9000 : 500);
console.log('server log:', readFileSync(LOG, 'utf8').split('\n').filter((l) => /finished|cancel|fail_task|tasks\//i.test(l)).slice(-6));
await mcp.disconnect().catch(() => {}); srv?.kill('SIGKILL'); process.exit(0);
