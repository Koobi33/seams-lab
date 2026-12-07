// @ai-sdk/mcp: getPrompt fails on a prompt message with an audio block.
// npm install && node repro.mjs   (AI_SDK_MCP=/path/to/ai/packages/mcp to test a local build)
const base = process.env.AI_SDK_MCP;
const { createMCPClient } = await import(base ? `${base}/dist/index.js` : '@ai-sdk/mcp');
const { StdioMCPTransport } = await import(base ? `${base}/dist/mcp-stdio/index.js` : '@ai-sdk/mcp/mcp-stdio');

const server = new URL('server.mjs', import.meta.url).pathname;
const mcp = await createMCPClient({ transport: new StdioMCPTransport({ command: 'node', args: [server], stderr: 'ignore' }) });

for (const name of ['text_only', 'with_image', 'with_audio']) {
    try {
        const r = await mcp.experimental_getPrompt({ name });
        console.log(name.padEnd(10), 'ok:', r.messages.map(m => `${m.role}/${m.content.type}`).join(', '));
    } catch (e) {
        console.log(name.padEnd(10), 'error:', e.message, '|', e.cause?.issues?.[0]?.message ?? e.cause?.message ?? '');
    }
}
await mcp.close();
