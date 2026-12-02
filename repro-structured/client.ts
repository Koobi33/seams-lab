import { MultiServerMCPClient } from '@langchain/mcp-adapters';

const client = new MultiServerMCPClient({
  mcpServers: { weather: { transport: 'stdio', command: 'npx', args: ['tsx', 'server.ts'] } },
});
const [weather] = await client.getTools();
const msg = await weather.invoke({ type: 'tool_call', id: 'call_1', name: weather.name, args: { city: 'Oslo' } });
console.log('content:', JSON.stringify(msg.content));
console.log('artifact:', JSON.stringify(msg.artifact));
await client.close();
