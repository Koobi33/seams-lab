// stdio MCP server with one prompt: text, audio, resource_link, embedded text resource, embedded blob resource.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const wav = Buffer.from('RIFF\0\0\0\0WAVEfmt ').toString('base64');
const user = content => ({ role: 'user', content });

const server = new McpServer({ name: 'lab', version: '1.0.0' });
server.registerPrompt('mixed', {}, () => ({
    messages: [
        user({ type: 'text', text: 'look at these' }),
        user({ type: 'audio', data: wav, mimeType: 'audio/wav' }),
        user({ type: 'resource_link', uri: 'lab://doc', name: 'doc', mimeType: 'text/plain' }),
        user({ type: 'resource', resource: { uri: 'lab://notes', mimeType: 'text/plain', text: 'notes body' } }),
        user({ type: 'resource', resource: { uri: 'lab://pixel', mimeType: 'image/png', blob: png } })
    ]
}));
await server.connect(new StdioServerTransport());
