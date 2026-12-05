// stdio MCP server: read_doc returns a text block and an embedded text resource.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

const server = new McpServer({ name: 'lab', version: '1.0.0' });
server.registerTool('read_doc', { description: 'Read the FAQ' }, async () => ({
    content: [
        { type: 'text', text: 'FAQ follows' },
        { type: 'resource', resource: { uri: 'file:///docs/faq.md', mimeType: 'text/markdown', text: 'Q: How do I reset? A: Hold the button for 10 s.' } }
    ]
}));
await server.connect(new StdioServerTransport());
