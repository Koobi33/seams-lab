// stdio MCP server with two tools; `search` has a nullable field written as a JSON Schema type list.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const tools = [
    { name: 'ping', inputSchema: { type: 'object', properties: {} } },
    {
        name: 'search',
        inputSchema: {
            type: 'object',
            properties: { query: { type: 'string' }, exact: { type: ['boolean', 'null'] } },
            required: ['query']
        }
    }
];
const server = new Server({ name: 'lab', version: '1.0.0' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
server.setRequestHandler(CallToolRequestSchema, async req => ({ content: [{ type: 'text', text: `${req.params.name} ran` }] }));
await server.connect(new StdioServerTransport());
