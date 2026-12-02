// Probe: a LangGraph agent with MCP tools; what each provider receives for rich tool results.
// fetch is stubbed per provider: step 1 returns a tool call, step 2 records the request body.
// Usage: tsx agent/langchain-graph-probe.ts <tool> [openai|anthropic]
import { ChatAnthropic } from '@langchain/anthropic';
import { createReactAgent } from '@langchain/langgraph/prebuilt';
import { MultiServerMCPClient } from '@langchain/mcp-adapters';
import { ChatOpenAI } from '@langchain/openai';

const toolName = process.argv[2] ?? 'media';
const provider = process.argv[3] ?? 'openai';
const args = toolName.startsWith('weather') ? { city: 'Oslo' } : {};
let n = 0;
const json = (o: unknown) => new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json' } });
const fetchStub: typeof fetch = async (_u, init) => {
    const body = JSON.parse(String(init!.body));
    if (n++ > 0) {
        const msgs = body.messages ?? [];
        const toolMsg = provider === 'openai' ? msgs.find((m: any) => m.role === 'tool') : msgs.flatMap((m: any) => (Array.isArray(m.content) ? m.content : [])).find((c: any) => c.type === 'tool_result');
        console.log(`${provider} received for ${toolName}:`, JSON.stringify(toolMsg).slice(0, 600));
    }
    if (provider === 'openai')
        return json({ id: 'c', object: 'chat.completion', created: 0, model: 'gpt-x', choices: [{ index: 0, finish_reason: n === 1 ? 'tool_calls' : 'stop', message: n === 1 ? { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: `lab_${toolName}`, arguments: JSON.stringify(args) } }] } : { role: 'assistant', content: 'done' } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
    return json({ id: 'm', type: 'message', role: 'assistant', model: 'claude-x', content: n === 1 ? [{ type: 'tool_use', id: 'toolu_1', name: `lab_${toolName}`, input: args }] : [{ type: 'text', text: 'done' }], stop_reason: n === 1 ? 'tool_use' : 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } });
};

const client = new MultiServerMCPClient({ mcpServers: { lab: { transport: 'stdio', command: 'npx', args: ['tsx', 'server/server.ts'] } } });
const model =
    provider === 'openai'
        ? new ChatOpenAI({ model: 'gpt-x', apiKey: 'stub', configuration: { fetch: fetchStub } })
        : new ChatAnthropic({ model: 'claude-x', apiKey: 'stub', clientOptions: { fetch: fetchStub } });
const agent = createReactAgent({ llm: model, tools: await client.getTools() });
try {
    const r = await agent.invoke({ messages: [{ role: 'user', content: `call ${toolName}` }] });
    console.log('final:', String(r.messages.at(-1)?.content).slice(0, 80));
} catch (e) {
    console.log('agent failed:', String(e).slice(0, 400));
}
await client.close();
process.exit(0);
