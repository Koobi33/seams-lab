// stdio MCP server with one tool that returns text plus a resource_link (MCP 2025-06-18).
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

const server = new McpServer({ name: 'lab', version: '1.0.0' });
server.registerTool('find_doc', { description: 'Find the FAQ' }, async () => ({
    content: [
        { type: 'text', text: 'here is the doc' },
        { type: 'resource_link', uri: 'file:///docs/faq.md', name: 'faq.md', mimeType: 'text/markdown' }
    ]
}));
await server.connect(new StdioServerTransport());
