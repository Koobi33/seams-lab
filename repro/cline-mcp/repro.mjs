// Cline SDK (@cline/core) MCP manager, two problems with one stdio server:
// 1. Aborting a tool call never tells the server (no notifications/cancelled): the work runs to the end.
// 2. Calls to one server run one at a time: a fast tool waits for a slow one to finish.
// npm install && node repro.mjs
import { readFileSync, rmSync } from 'node:fs';
import { InMemoryMcpManager, createDefaultMcpServerClientFactory } from '@cline/core';

const serverLog = new URL('server.log', import.meta.url);
rmSync(serverLog, { force: true });

const manager = new InMemoryMcpManager({ clientFactory: createDefaultMcpServerClientFactory() });
await manager.registerServer({
    name: 'lab',
    transport: { type: 'stdio', command: 'node', args: [new URL('server.mjs', import.meta.url).pathname] }
});
await manager.listTools('lab');
const context = signal => ({ agentId: 'repro', iteration: 0, signal });

// 1. abort after 1 s; the server logs to stderr whether it was cancelled
const controller = new AbortController();
setTimeout(() => controller.abort(), 1000);
await manager.callTool({ serverName: 'lab', toolName: 'slow_task', arguments: { seconds: 5 }, context: context(controller.signal) })
    .catch(e => console.log('1. call aborted on the client:', e.name));
await new Promise(r => setTimeout(r, 5000));
console.log('   server:', readFileSync(serverLog, 'utf8').trim());

// 2. a 5 s call, then a ping 200 ms later
const t0 = Date.now();
const slow = manager.callTool({ serverName: 'lab', toolName: 'slow_task', arguments: { seconds: 5 }, context: context() });
await new Promise(r => setTimeout(r, 200));
const t1 = Date.now();
await manager.callTool({ serverName: 'lab', toolName: 'ping', arguments: {}, context: context() });
console.log(`2. ping took ${Date.now() - t1} ms (sent ${t1 - t0} ms after slow_task)`);
await slow;
await manager.dispose();
process.exit(0);
