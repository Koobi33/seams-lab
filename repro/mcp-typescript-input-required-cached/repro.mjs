// A resource asks "Which month?" and answers for that month. It is read twice; the second read must ask again.
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { acceptedContent, createMcpHandler, inputRequired, McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

const Month = z.object({ month: z.string() });
const handler = createMcpHandler(() => {
    const server = new McpServer(
        { name: 'operator', version: '1.0.0' },
        { cacheHints: { 'resources/read': { ttlMs: 60_000, cacheScope: 'private' } } }
    );
    server.registerResource('bill', 'bill://month', {}, async (uri, ctx) => {
        const answer = acceptedContent(ctx.mcpReq.inputResponses, 'q', Month);
        if (!answer) {
            return inputRequired({ inputRequests: { q: inputRequired.elicit({ message: 'Which month?', requestedSchema: Month }) } });
        }
        return { contents: [{ uri: uri.href, text: `The bill for ${answer.month}` }] };
    });
    return server;
});

const client = new Client(
    { name: 'assistant', version: '1.0.0' },
    { versionNegotiation: { mode: 'auto' }, capabilities: { elicitation: { form: {} } } }
);
const months = ['November', 'December'];
client.setRequestHandler('elicitation/create', async () => {
    const month = months.shift();
    console.log(`Which month? ${month}`);
    return { action: 'accept', content: { month } };
});
// Client and server talk in this process: no port, no key.
await client.connect(
    new StreamableHTTPClientTransport(new URL('http://localhost/mcp'), { fetch: (url, init) => handler.fetch(new Request(url, init)) })
);
for (let read = 1; read <= 2; read++) {
    const { contents } = await client.readResource({ uri: 'bill://month' });
    console.log(contents[0].text);
}
await client.close();
if (months.length > 0) console.log('=> the second read did not ask, it got the answer of the first one');
