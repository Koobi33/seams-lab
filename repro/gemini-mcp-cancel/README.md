# Gemini CLI: cancelling an MCP tool call doesn't cancel it on the server

```
npm install
node repro.mjs
```

Output on @google/gemini-cli-core 0.72.0 (`@modelcontextprotocol/sdk` 1.x stdio server, Node 26), abort after 1 s:

```
execute rejected after 1003 ms: Tool call aborted
[server] slow_task started (5s)
[server] slow_task ran all 5s
```

`DiscoveredMCPToolInvocation.execute()` races the call against the abort signal locally, but `McpCallableTool.callTool()` calls `client.callTool()` without the signal, so the SDK never sends `notifications/cancelled` and the server keeps running the tool.

With the signal passed through (`GEMINI_CORE=/path/to/gemini-cli/packages/core/dist/index.js node repro.mjs`):

```
execute rejected after 1005 ms: Tool call aborted
[server] slow_task started (5s)
[server] got notifications/cancelled
[server] slow_task cancelled after 1s
```
