// The other direction: a TypeScript SDK client sends half an emoji to an rmcp server. Usage: node client.mjs <server binary>
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const NOTE = "Deploy finished 🚀 all green";
const client = new Client({ name: "cut", version: "1.0.0" });
await client.connect(new StdioClientTransport({ command: process.argv[2] }));
for (const max of [18, 17, 18]) {
  const start = Date.now();
  const result = await client
    .callTool({ name: "echo", arguments: { text: NOTE.slice(0, max) } }, undefined, { timeout: 10_000 })
    .then(r => JSON.stringify(r.content), e => String(e));
  console.log(`slice(0, ${max})`, `${Date.now() - start} ms`, result);
}
await client.close();
