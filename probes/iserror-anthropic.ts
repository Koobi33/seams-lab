// Probe: does an MCP isError tool result reach Anthropic as is_error: true? No API key: fetch is stubbed.
// Usage: tsx probes/iserror-anthropic.ts
import { createAnthropic } from '@ai-sdk/anthropic';
import { createMCPClient } from '@ai-sdk/mcp';
import { Experimental_StdioMCPTransport } from '@ai-sdk/mcp/mcp-stdio';
import { generateText, stepCountIs } from 'ai';

const reply = (content: unknown[], stop: string) =>
    new Response(
        JSON.stringify({ id: 'msg_x', type: 'message', role: 'assistant', model: 'claude-x', content, stop_reason: stop, usage: { input_tokens: 1, output_tokens: 1 } }),
        { headers: { 'content-type': 'application/json' } }
    );
let n = 0;
const fetchStub: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init!.body));
    if (n++ === 0) return reply([{ type: 'tool_use', id: 'toolu_1', name: 'fail', input: { mode: 'isError' } }], 'tool_use');
    const tr = body.messages.flatMap((m: any) => (Array.isArray(m.content) ? m.content : [])).find((c: any) => c.type === 'tool_result');
    console.log('tool_result sent to Anthropic:', JSON.stringify(tr));
    return reply([{ type: 'text', text: 'done' }], 'end_turn');
};

const mcp = await createMCPClient({ transport: new Experimental_StdioMCPTransport({ command: 'npx', args: ['tsx', 'server/server.ts'] }) });
try {
    const r = await generateText({
        model: createAnthropic({ apiKey: 'stub', fetch: fetchStub })('claude-x'),
        tools: await mcp.tools(),
        stopWhen: stepCountIs(3),
        prompt: 'call fail'
    });
    const parts = r.steps[0].content.filter(p => p.type === 'tool-result' || p.type === 'tool-error').map(p => p.type);
    console.log('step 0 tool parts:', parts);
} finally {
    await mcp.close();
}
