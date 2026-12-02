// MCP TS SDK v2 client and LangChain mcp-adapters against a tool that never answers, default options. Usage: tsx probes/cmp-hang.ts <v2|lc>
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { MultiServerMCPClient } from '@langchain/mcp-adapters';
const server = { command: 'npx', args: ['tsx', 'probes/hang-server.ts'] };
const cap = <T,>(p: Promise<T>) => Promise.race([p.then(() => 'resolved', (e: any) => `rejected: ${e.message}`), new Promise(r => setTimeout(() => r('still pending'), 75_000))]);
const which = process.argv[2];
const t0 = Date.now();
if (which === 'v2') {
  const c = new Client({ name: 'cmp', version: '1' });
  await c.connect(new StdioClientTransport(server));
  const t1 = Date.now();
  const r = await cap(c.callTool({ name: 'hang', arguments: {} }));
  console.log(`MCP TS SDK v2: after ${Math.round((Date.now() - t1) / 1000)}s: ${r}`);
} else {
  const lc = new MultiServerMCPClient({ mcpServers: { s: { transport: 'stdio', ...server } } });
  const [tool] = await lc.getTools();
  const t1 = Date.now();
  const r = await cap(tool.invoke({}));
  console.log(`LangChain mcp-adapters: after ${Math.round((Date.now() - t1) / 1000)}s: ${r}`);
}
process.exit(0);
