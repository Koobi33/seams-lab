# Genkit: aborting `ai.generate()` doesn't cancel the MCP tool call it is waiting on

```
npm install
node repro.mjs
```

Output on genkit and @genkit-ai/mcp 1.44.0 (`@modelcontextprotocol/sdk` 1.32 server, Node 26), abort after 1 s:

```
[server] slow_task ran all 5s
generate rejected after 5166 ms: This operation was aborted
```

The tool action gets the abort signal in its context but calls `client.callTool()` without it, so the request is never cancelled and `generate()` waits for the tool to finish.
