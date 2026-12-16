// Probe: tools/list_changed with @ai-sdk/mcp. After add_tool registers late_tool, does client.tools() see it?
import { createMCPClient } from '@ai-sdk/mcp';
import { Experimental_StdioMCPTransport } from '@ai-sdk/mcp/mcp-stdio';
const client = await createMCPClient({ transport: new Experimental_StdioMCPTransport({ command: 'npx', args: ['tsx', 'server/server.ts'] }) });
const before = Object.keys(await client.tools());
await (await client.tools()).add_tool.execute({}, { toolCallId: '1', messages: [] });
await new Promise(r => setTimeout(r, 500));
const after = Object.keys(await client.tools());
console.log('late_tool before:', before.includes('late_tool'), 'after:', after.includes('late_tool'));
await client.close();
