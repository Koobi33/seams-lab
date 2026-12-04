// Cline InMemoryMcpManager: does one slow tool call hold up other calls to the same server?
import path from 'node:path';
import { InMemoryMcpManager, createDefaultMcpServerClientFactory } from '@cline/core';

const ROOT = path.resolve(import.meta.dirname, '..');
const manager = new InMemoryMcpManager({ clientFactory: createDefaultMcpServerClientFactory() });
await manager.registerServer({ name: 'lab', transport: { type: 'stdio', command: 'npx', args: ['tsx', path.join(ROOT, 'server/server.ts')] } });
await manager.listTools('lab');
const ctx = { agentId: 'probe', iteration: 0 };
const t0 = Date.now();
const slow = manager.callTool({ serverName: 'lab', toolName: 'slow_task', arguments: { seconds: 5 }, context: ctx }).then(() => console.log(`slow_task done at ${Date.now() - t0} ms`));
await new Promise(r => setTimeout(r, 200));
const t1 = Date.now();
await manager.callTool({ serverName: 'lab', toolName: 'weather', arguments: { city: 'Oslo' }, context: ctx });
console.log(`weather (started at 200 ms) took ${Date.now() - t1} ms`);
await slow;
await manager.dispose();
process.exit(0);
