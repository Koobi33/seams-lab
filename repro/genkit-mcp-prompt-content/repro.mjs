// @genkit-ai/mcp: audio, resource_link and embedded resource content in an MCP prompt is lost on conversion.
// npm install && node repro.mjs   (GENKIT_MCP=/path/to/genkit/js/plugins/mcp to test a local build)
import { genkit } from 'genkit';
const { createMcpClient } = await import(process.env.GENKIT_MCP ? `${process.env.GENKIT_MCP}/lib/index.mjs` : '@genkit-ai/mcp');

const ai = genkit({});
const model = ai.defineModel({ name: 'echo', supports: { media: true } }, async () => ({ message: { role: 'model', content: [{ text: 'ok' }] } }));
const mcp = createMcpClient({ name: 'lab', mcpServer: { command: 'node', args: [new URL('server.mjs', import.meta.url).pathname] } });
await mcp.ready();

const prompt = await mcp.getPrompt(ai, 'mixed');
const { messages } = await prompt.render();
const show = p => JSON.stringify(p, (k, v) => (typeof v === 'string' && v.length > 40 ? v.slice(0, 40) + '...' : v));
for (const m of messages) console.log(m.role, show(m.content));

try {
    const r = await prompt(undefined, { model });
    console.log('generate:', r.text);
} catch (e) {
    console.log('generate error:', e.status, e.message);
}
await mcp.disable();
process.exit(0);
