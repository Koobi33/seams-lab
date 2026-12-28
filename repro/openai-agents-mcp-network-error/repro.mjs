// The same steps with @openai/agents. PYTHON must point to an interpreter that has mcp 2.x.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { MCPServerStreamableHttp } from '@openai/agents';

const url = 'http://127.0.0.1:41973/mcp';
const start = async () => {
  const child = spawn(process.env.PYTHON ?? 'python', [new URL('repro.py', import.meta.url).pathname, 'server'], { stdio: 'ignore' });
  while (!(await fetch(url).then(() => true, () => false))) await new Promise((r) => setTimeout(r, 50));
  return child;
};
const call = async (server, text) => {
  try { console.log(`${text}: ok ${(await server.callTool('echo', { text }))[0].text}`); }
  catch (error) { console.log(`${text}: ${error.name} ${error.message}`); }
};
let child = await start();
const server = new MCPServerStreamableHttp({ url });
await server.connect();
await call(server, 'before');
child.kill('SIGKILL'); await once(child, 'exit');
await call(server, 'while down');
child = await start();
await call(server, 'after-0');
await call(server, 'after-1');
await server.close(); child.kill('SIGKILL');
