// stdio MCP server with three prompts: text only, user image, assistant audio.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const wav = Buffer.from('RIFF\0\0\0\0WAVEfmt ').toString('base64');
const text = t => ({ type: 'text', text: t });

const server = new McpServer({ name: 'lab', version: '1.0.0' });
server.registerPrompt('text_only', {}, () => ({ messages: [{ role: 'user', content: text('hi') }] }));
server.registerPrompt('with_image', {}, () => ({
    messages: [{ role: 'user', content: { type: 'image', data: png, mimeType: 'image/png' } }]
}));
server.registerPrompt('with_audio', {}, () => ({
    messages: [
        { role: 'user', content: text('transcribe this') },
        { role: 'assistant', content: { type: 'audio', data: wav, mimeType: 'audio/wav' } }
    ]
}));
await server.connect(new StdioServerTransport());
