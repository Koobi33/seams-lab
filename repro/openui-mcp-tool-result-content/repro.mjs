// @openuidev/lang-core: what the Renderer's MCP tool provider returns for spec-valid tool results.
// npm install && node repro.mjs   (OPENUI_LANG_CORE=/path/to/openui/packages/lang-core to test a local build)
// The Renderer does exactly this for an MCP client: extractToolResult(await client.callTool({ name, arguments })).
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
const base = process.env.OPENUI_LANG_CORE;
const { extractToolResult } = await import(base ? `${base}/dist/index.mjs` : '@openuidev/lang-core');

const client = new Client({ name: 'repro', version: '1.0.0' });
await client.connect(new StdioClientTransport({ command: 'node', args: [new URL('server.mjs', import.meta.url).pathname], stderr: 'ignore' }));
for (const { name } of (await client.listTools()).tools) {
    const raw = await client.callTool({ name, arguments: {} });
    const blocks = raw.content.map(c => c.type).join(',');
    console.log(name.padEnd(23), `[${blocks}]`.padEnd(15), '->', JSON.stringify(extractToolResult(raw)));
}
await client.close();
