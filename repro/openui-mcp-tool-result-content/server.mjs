// stdio MCP server: one tool per CallToolResult shape.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const text = t => ({ type: 'text', text: t });
const results = {
    two_text_blocks: { content: [text('line one'), text('line two')] },
    two_json_blocks: { content: [text('{"id":1}'), text('{"id":2}')] },
    image_only: { content: [{ type: 'image', data: png, mimeType: 'image/png' }] },
    audio_only: { content: [{ type: 'audio', data: 'UklGRg==', mimeType: 'audio/wav' }] },
    resource_link_only: { content: [{ type: 'resource_link', uri: 'file:///report.csv', name: 'report.csv', mimeType: 'text/csv' }] },
    embedded_resource_only: { content: [{ type: 'resource', resource: { uri: 'file:///a.json', mimeType: 'application/json', text: '{"x":1}' } }] },
};
const server = new McpServer({ name: 'lab', version: '1.0.0' });
for (const [name, result] of Object.entries(results)) server.registerTool(name, {}, () => result);
await server.connect(new StdioServerTransport());
