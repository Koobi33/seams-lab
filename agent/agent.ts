// seams-lab agent: Vercel AI SDK v6 + MCP client. Usage: tsx agent/agent.ts [--http URL] "question"
// With OPENAI_BASE_URL set (Inspect agent bridge), the model goes through the bridge's Responses API.
import { createMCPClient } from '@ai-sdk/mcp';
import { Experimental_StdioMCPTransport } from '@ai-sdk/mcp/mcp-stdio';
import { createOpenAI } from '@ai-sdk/openai';
import { xai } from '@ai-sdk/xai';
import { generateText, stepCountIs } from 'ai';

const args = process.argv.slice(2);
const httpUrl = args.includes('--http') ? args[args.indexOf('--http') + 1] : undefined;
const question = args.filter((a, i) => a !== '--http' && args[i - 1] !== '--http').join(' ') || 'What is the release codename? Use the tools.';

const mcp = await createMCPClient({
    transport: httpUrl
        ? { type: 'http', url: httpUrl }
        : new Experimental_StdioMCPTransport({ command: 'npx', args: ['tsx', 'server/server.ts'] })
});

try {
    const tools = await mcp.tools();
    console.error(`[agent] tools: ${Object.keys(tools).join(', ')}`);
    const result = await generateText({
        model: process.env.OPENAI_BASE_URL
            ? createOpenAI({ baseURL: process.env.OPENAI_BASE_URL, apiKey: 'bridge' }).responses('inspect')
            : xai(process.env.SEAMS_MODEL ?? 'grok-4.20-0309-non-reasoning'),
        tools,
        stopWhen: stepCountIs(6),
        prompt: question,
        // SEAMS_STORE=false: resend items instead of item_reference ids (probe for the bridge).
        ...(process.env.SEAMS_STORE === 'false' && { providerOptions: { openai: { store: false } } })
    });
    for (const step of result.steps) {
        for (const c of step.toolCalls) console.error(`[agent] call ${c.toolName} ${JSON.stringify(c.input)}`);
    }
    console.log(result.text);
} finally {
    await mcp.close();
}
