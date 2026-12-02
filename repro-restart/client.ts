import { MultiServerMCPClient } from '@langchain/mcp-adapters';

const client = new MultiServerMCPClient({
  mcpServers: {
    crashy: { transport: 'stdio', command: 'npx', args: ['tsx', 'server.ts'], restart: { enabled: true, maxAttempts: 3, delayMs: 200 } },
  },
});
const tools = await client.getTools();
const ping = tools.find(t => t.name.endsWith('ping'))!;
const crash = tools.find(t => t.name.endsWith('crash'))!;

console.log('ping:', await ping.invoke({}));
await crash.invoke({}).catch(e => console.log('crash:', String(e)));
await new Promise(r => setTimeout(r, 3000)); // the adapter restarts the server here
console.log('ping after restart:', await ping.invoke({}).catch(e => String(e)));
const fresh = (await client.getTools()).find(t => t.name.endsWith('ping'))!;
console.log('fresh ping:', await fresh.invoke({}));
await client.close();
