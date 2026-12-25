// TypeScript SDK client. Usage: node client.mjs <url>
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const client = new Client({ name: 'repro', version: '1' });
await client.connect(new StreamableHTTPClientTransport(new URL(process.argv[2])));
for (const { name } of (await client.listTools()).tools) {
    const result = await client.callTool({ name, arguments: {} }, { timeout: 5000 }).then(r => r.content[0].text, e => `error: ${e.message}`);
    console.log(name, result);
}
process.exit(0);
