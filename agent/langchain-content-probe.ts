// Probe: what @langchain/mcp-adapters hands to the model for structuredContent, images and resource links.
// Usage: tsx agent/langchain-content-probe.ts
import { MultiServerMCPClient } from '@langchain/mcp-adapters';

const client = new MultiServerMCPClient({ mcpServers: { lab: { transport: 'stdio', command: 'npx', args: ['tsx', 'server/server.ts'] } } });
const tools = Object.fromEntries((await client.getTools()).map(t => [t.name.replace(/^lab_/, ''), t]));
for (const [name, args] of [['weather', { city: 'Oslo' }], ['weather_struct_only', { city: 'Oslo' }], ['media', {}]] as const) {
    try {
        const r: any = await tools[name].invoke({ type: 'tool_call', id: `tc-${name}`, name: tools[name].name, args });
        console.log(`${name}: status=${r.status} content=${JSON.stringify(r.content).slice(0, 260)} artifact=${JSON.stringify(r.artifact).slice(0, 200)}`);
    } catch (e) {
        console.log(`${name}: rejected ${String(e).slice(0, 200)}`);
    }
}
await client.close();
process.exit(0);
