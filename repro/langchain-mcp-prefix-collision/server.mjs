// Stdio MCP server that lists one tool, named by argv[2]. Nothing else.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const name = process.argv[2];
const server = new Server({ name: 'one-tool', version: '1.0.0' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [{ name, description: `Tool ${name}`, inputSchema: { type: 'object', properties: {} } }]
}));
server.setRequestHandler(CallToolRequestSchema, async req => ({ content: [{ type: 'text', text: `${req.params.name} ran` }] }));
await server.connect(new StdioServerTransport());
