// Cline SDK (@cline/core) stdio MCP client and server-to-client requests.
// npm install && node repro.mjs
// CLINE_CORE=/path/to/cline/sdk/packages/core/dist/index.js node repro.mjs   (a build from source)
import { readFileSync, rmSync } from 'node:fs';
const { InMemoryMcpManager, createDefaultMcpServerClientFactory } = await import(process.env.CLINE_CORE ?? '@cline/core');

const serverLog = new URL('server.log', import.meta.url);
rmSync(serverLog, { force: true });

const manager = new InMemoryMcpManager({ clientFactory: createDefaultMcpServerClientFactory() });
await manager.registerServer({
    name: 'collide',
    transport: { type: 'stdio', command: 'python3', args: [new URL('server.py', import.meta.url).pathname] },
    timeoutSeconds: 5
});
await manager.listTools('collide');
const result = await manager.callTool({
    serverName: 'collide', toolName: 'weather', arguments: {}, context: { agentId: 'repro', iteration: 0 }
});
console.log('client: tools/call result =', JSON.stringify(result));
await new Promise(r => setTimeout(r, 1500)); // let the server log any late replies
await manager.dispose();
console.log(readFileSync(serverLog, 'utf8').trim());
process.exit(0);
