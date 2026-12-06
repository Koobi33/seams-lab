// @ai-sdk/mcp: listResourceTemplates() has no way to pass a cursor, so page 2 is unreachable.
// npm install && node repro.mjs   (AI_SDK_MCP=/path/to/ai/packages/mcp to test a local build)
const base = process.env.AI_SDK_MCP;
const { createMCPClient } = await import(base ? `${base}/dist/index.js` : '@ai-sdk/mcp');
const { StdioMCPTransport } = await import(base ? `${base}/dist/mcp-stdio/index.js` : '@ai-sdk/mcp/mcp-stdio');

const server = new URL('server.mjs', import.meta.url).pathname;
const mcp = await createMCPClient({ transport: new StdioMCPTransport({ command: 'node', args: [server], stderr: 'ignore' }) });

const names = r => (r.resources ?? r.resourceTemplates).map(x => x.name);
const r1 = await mcp.listResources();
const r2 = await mcp.listResources({ params: { cursor: r1.nextCursor } });
console.log('listResources          page 1:', names(r1), 'nextCursor:', r1.nextCursor);
console.log('listResources          page 2:', names(r2));

const t1 = await mcp.listResourceTemplates();
const t2 = await mcp.listResourceTemplates({ params: { cursor: t1.nextCursor } });
console.log('listResourceTemplates  page 1:', names(t1), 'nextCursor:', t1.nextCursor);
console.log('listResourceTemplates  page 2:', names(t2));
await mcp.close();
