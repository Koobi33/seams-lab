// tools/list_changed: after the server adds late_tool and notifies, does the client's own tool listing pick it up?
// Usage: npx tsx probes/list-changed.ts [ai-sdk|langchain|mastra|cline]
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const SERVER = { command: 'npx', args: ['tsx', path.join(ROOT, 'server/server.ts')] };
const which = process.argv[2] ?? 'ai-sdk';
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const has = (names: string[]) => names.some(n => n.endsWith('late_tool'));

let list: () => Promise<string[]>, call: (name: string) => Promise<unknown>, close: () => Promise<unknown>;
if (which === 'ai-sdk') {
    const { createMCPClient } = await import('@ai-sdk/mcp');
    const { Experimental_StdioMCPTransport } = await import('@ai-sdk/mcp/mcp-stdio');
    const c = await createMCPClient({ transport: new Experimental_StdioMCPTransport(SERVER) });
    list = async () => Object.keys(await c.tools());
    call = async n => (await c.tools())[n].execute({}, { toolCallId: 'x', messages: [] });
    close = () => c.close();
} else if (which === 'langchain') {
    const { MultiServerMCPClient } = await import('@langchain/mcp-adapters');
    const c = new MultiServerMCPClient({ mcpServers: { lab: { transport: 'stdio', ...SERVER } } });
    list = async () => (await c.getTools()).map(t => t.name);
    call = async n => (await c.getTools()).find(t => t.name.endsWith(n))!.invoke({});
    close = () => c.close();
} else if (which === 'mastra') {
    const { MCPClient } = await import('@mastra/mcp');
    const c = new MCPClient({ id: `lc-${process.pid}`, servers: { lab: SERVER } });
    list = async () => Object.keys(await c.listTools());
    call = async n => { const t = await c.listTools(); return t[Object.keys(t).find(k => k.endsWith(n))!].execute({}, {}); };
    close = () => c.disconnect();
} else {
    const { InMemoryMcpManager, createDefaultMcpServerClientFactory } = await import('@cline/core');
    const m = new InMemoryMcpManager({ clientFactory: createDefaultMcpServerClientFactory() });
    await m.registerServer({ name: 'lab', transport: { type: 'stdio', ...SERVER } });
    list = async () => (await m.listTools('lab')).map((t: any) => t.name);
    call = n => m.callTool({ serverName: 'lab', toolName: n, arguments: {}, context: { agentId: 'p', iteration: 0 } });
    close = () => m.dispose();
}
const before = await list();
await call(before.find(n => n.endsWith('add_tool'))!);
await sleep(1500);
const after1 = await list();
await sleep(6000); // past caches with a short TTL (Cline: 5 s)
const after2 = await list();
const lateCall = await call('late_tool').then(() => 'ok', (e: any) => `fails: ${String(e?.message ?? e).slice(0, 80)}`);
console.log(JSON.stringify({ client: which, before: has(before), after1_5s: has(after1), after7_5s: has(after2), callLateTool: lateCall }));
await close();
process.exit(0);
