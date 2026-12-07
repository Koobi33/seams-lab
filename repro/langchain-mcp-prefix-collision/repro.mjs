// Server "a" lists tool "b_c"; server "a_b" lists tool "c". Default prefixing ("<server>_<tool>")
// turns both into "a_b_c", and listTools() rejects for every server.
// ADAPTERS=<path to a local build's dist/index.js> runs the same check against a checkout.
const { MultiServerMCPClient } = await import(process.env.ADAPTERS ?? '@langchain/mcp-adapters');

const server = tool => ({ transport: 'stdio', command: process.execPath, args: ['server.mjs', tool] });
const client = new MultiServerMCPClient({ mcpServers: { a: server('b_c'), a_b: server('c') } });
try {
    const toolsets = await client.listToolsets();
    console.log('listToolsets:', Object.fromEntries(Object.entries(toolsets).map(([k, v]) => [k, v.map(t => t.name)])));
    const tools = await client.listTools();
    console.log('listTools:', tools.map(t => t.name));
} catch (err) {
    console.log(`${err.constructor.name}: ${err.message}`);
} finally {
    await client.close();
}
