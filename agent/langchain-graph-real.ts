// Probe: LangGraph agent + MCP tools against a real OpenAI-compatible API (xAI). Usage: tsx agent/langchain-graph-real.ts <tool>
import { createReactAgent } from '@langchain/langgraph/prebuilt';
import { MultiServerMCPClient } from '@langchain/mcp-adapters';
import { ChatOpenAI } from '@langchain/openai';

const toolName = process.argv[2] ?? 'media';
const client = new MultiServerMCPClient({ mcpServers: { lab: { transport: 'stdio', command: 'npx', args: ['tsx', 'server/server.ts'] } } });
const model = new ChatOpenAI({ model: 'grok-4.20-0309-non-reasoning', apiKey: process.env.XAI_API_KEY, configuration: { baseURL: 'https://api.x.ai/v1' } });
const agent = createReactAgent({ llm: model, tools: await client.getTools() });
try {
    const r = await agent.invoke({ messages: [{ role: 'user', content: process.env.PROMPT ?? `Call the lab_${toolName} tool once${toolName.startsWith('weather') ? ' for Oslo' : ''}, then describe in one sentence what it returned.` }] });
    console.log(`${toolName} final:`, String(r.messages.at(-1)?.content).slice(0, 200));
} catch (e) {
    console.log(`${toolName} agent failed:`, String(e).slice(0, 500));
}
await client.close();
process.exit(0);
