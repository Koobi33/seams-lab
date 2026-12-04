// Aborting ai.generate() while it runs an MCP tool: the MCP request is never cancelled.
// npm install && node repro.mjs
import { genkit } from 'genkit';
import { createMcpClient } from '@genkit-ai/mcp';

const ai = genkit({});
// A scripted model: asks for the slow tool once, then answers.
const model = ai.defineModel({ name: 'scripted', supports: { tools: true } }, async req =>
    req.messages.some(m => m.role === 'tool')
        ? { message: { role: 'model', content: [{ text: 'ok' }] } }
        : { message: { role: 'model', content: [{ toolRequest: { name: 'slow_task', input: { seconds: 5 }, ref: '1' } }] } }
);
const mcp = createMcpClient({ name: 'lab', mcpServer: { command: 'node', args: [new URL('server.mjs', import.meta.url).pathname] } });
await mcp.ready();
const tools = await mcp.getActiveTools(ai);

const controller = new AbortController();
setTimeout(() => controller.abort(), 1000);
const t0 = Date.now();
try {
    await ai.generate({ model, prompt: 'go', tools, abortSignal: controller.signal });
    console.log(`generate resolved after ${Date.now() - t0} ms`);
} catch (e) {
    console.log(`generate rejected after ${Date.now() - t0} ms: ${e.message}`);
}
await new Promise(r => setTimeout(r, 5000)); // let the server finish or report the cancel
await mcp.disable();
process.exit(0);
