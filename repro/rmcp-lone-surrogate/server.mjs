// A TypeScript SDK server whose tools cut text to a length, the usual way: text.slice(0, max).
// The cut lands inside an emoji, so the string ends in half of a surrogate pair and JSON.stringify writes "\ud83d".
import { createServer } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

const NOTE = "Deploy finished 🚀 all green";
function build() {
  const server = new McpServer({ name: "notes", version: "1.0.0" });
  for (const [name, max] of [["preview_ok", 18], ["preview_cut", 17]])
    server.registerTool(name, { description: `First ${max} characters of the note` }, async () => {
      console.error(`[server] ${name} ran`);
      return { content: [{ type: "text", text: NOTE.slice(0, max) }] };
    });
  return server;
}

const mode = process.argv[2] ?? "stdio";
if (mode === "stdio") await build().connect(new StdioServerTransport());
else
  createServer(async (req, res) => {
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: mode === "json" });
    await build().connect(transport);
    await transport.handleRequest(req, res);
  }).listen(Number(process.argv[3]), "127.0.0.1");
