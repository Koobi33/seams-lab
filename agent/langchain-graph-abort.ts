// Probe: AbortSignal passed to a LangGraph agent; does it cancel the running MCP tool on the server?
// Also: one of two MCP servers fails to start — what does getTools() do? Usage: tsx agent/langchain-graph-abort.ts <abort|badserver>
import { createReactAgent } from '@langchain/langgraph/prebuilt';
import { MultiServerMCPClient } from '@langchain/mcp-adapters';
import { ChatOpenAI } from '@langchain/openai';

const mode = process.argv[2] ?? 'abort';
let n = 0;
const json = (o: unknown) => new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json' } });
const fetchStub: typeof fetch = async () =>
    json({ id: 'c', object: 'chat.completion', created: 0, model: 'gpt-x', choices: [{ index: 0, finish_reason: n++ === 0 ? 'tool_calls' : 'stop', message: n === 1 ? { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'lab_slow_task', arguments: '{"seconds":6}' } }] } : { role: 'assistant', content: 'done' } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });

const servers: Record<string, any> = { lab: { transport: 'stdio', command: 'npx', args: ['tsx', 'server/server.ts'] } };
if (mode === 'badserver') servers.broken = { transport: 'stdio', command: 'node', args: ['-e', 'process.exit(1)'] };
const client = new MultiServerMCPClient({ mcpServers: servers });
let tools;
try {
    tools = await client.getTools();
    console.log('getTools:', tools.map(t => t.name).join(', '));
} catch (e) {
    console.log('getTools failed:', String(e).slice(0, 300));
    process.exit(0);
}
if (mode === 'abort') {
    const agent = createReactAgent({ llm: new ChatOpenAI({ model: 'gpt-x', apiKey: 'stub', configuration: { fetch: fetchStub } }), tools });
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 2500);
    const t0 = Date.now();
    await agent.invoke({ messages: [{ role: 'user', content: 'run slow task' }] }, { signal: ac.signal }).then(() => console.log('agent finished')).catch(e => console.log(`agent rejected after ${Date.now() - t0}ms: ${String(e).slice(0, 120)}`));
    await new Promise(r => setTimeout(r, 5000));
}
await client.close();
process.exit(0);
