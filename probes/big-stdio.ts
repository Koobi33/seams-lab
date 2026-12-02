import { createMCPClient } from '@ai-sdk/mcp';
import { Experimental_StdioMCPTransport } from '@ai-sdk/mcp/mcp-stdio';
const mcp = await createMCPClient({ transport: new Experimental_StdioMCPTransport({ command: 'npx', args: ['tsx', 'server/server.ts'] }) });
const tools = await mcp.tools();
for (const mb of [10, 20, 40, 80]) { const t = Date.now(); await tools.big_output.execute!({ bytes: mb * 1048576 }, { toolCallId: 'x', messages: [] }); console.log(`${mb}MB ${Date.now() - t}ms`); }
await mcp.close(); process.exit(0);
