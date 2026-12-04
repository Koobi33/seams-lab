// Mastra Agent with MCP tools: does agent.generate({ abortSignal }) cancel the running MCP tool on the server?
// The model is scripted (ai/test MockLanguageModelV3): first a tool call to slow_task(5), then text.
import path from 'node:path';
import { Agent } from '@mastra/core/agent';
import { MCPClient } from '@mastra/mcp';
import { MockLanguageModelV3 } from 'ai/test';

const ROOT = path.resolve(import.meta.dirname, '..');
const mode = process.argv[2] ?? 'generate';
let step = 0;
const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
const model = new MockLanguageModelV3({
    doGenerate: async () =>
        step++ === 0
            ? { content: [{ type: 'tool-call', toolCallId: 'c1', toolName: 'lab_slow_task', input: '{"seconds":5}' }], finishReason: { unified: 'tool-calls', raw: 'tool_calls' }, usage, warnings: [] }
            : { content: [{ type: 'text', text: 'done' }], finishReason: { unified: 'stop', raw: 'stop' }, usage, warnings: [] }
} as any);
const mcp = new MCPClient({ id: `probe-${process.pid}`, servers: { lab: { command: 'npx', args: ['tsx', path.join(ROOT, 'server/server.ts')] } } });
const agent = new Agent({ id: 'probe', name: 'probe', instructions: 'use tools', model, tools: await mcp.listTools() });
const controller = new AbortController();
setTimeout(() => controller.abort(), 1000);
const t0 = Date.now();
try {
    if (mode === 'stream') {
        const s = await agent.stream('go', { abortSignal: controller.signal });
        for await (const _ of s.fullStream) { /* drain */ }
        console.log(`stream ended after ${Date.now() - t0} ms`);
    } else {
        await agent.generate('go', { abortSignal: controller.signal });
        console.log(`generate resolved after ${Date.now() - t0} ms`);
    }
} catch (e: any) {
    console.log(`${mode} rejected after ${Date.now() - t0} ms: ${String(e?.message ?? e).slice(0, 100)}`);
}
await new Promise(r => setTimeout(r, 5500));
await mcp.disconnect();
process.exit(0);
