// paging scenario: tools/list answers in two pages; second_page_tool is only on page 2.
// A client that ignores nextCursor never sees it.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const tool = name => ({ name, description: `Tool ${name}`, inputSchema: { type: 'object', properties: {} } });
const server = new Server({ name: 'paged', version: '1.0.0' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async req =>
    req.params?.cursor === 'page2'
        ? { tools: [tool('second_page_tool')] }
        : { tools: [tool('first_page_tool')], nextCursor: 'page2' }
);
server.setRequestHandler(CallToolRequestSchema, async req => ({ content: [{ type: 'text', text: `${req.params.name} ran` }] }));
await server.connect(new StdioServerTransport());
