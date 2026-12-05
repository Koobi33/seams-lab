# Codex: an MCP tool result over 8 MiB closes the stdio transport for the rest of the session

```
npm install
./run.sh 9000000
```

`run.sh` runs `codex exec` against a scripted Responses API model (`model.mjs`) and a stdio MCP server on the v2 TypeScript SDK (`server.mjs`). The model calls `big_output` (a 9,000,000-byte text result), then the small `weather` tool, and prints what Codex sent back for each.

Codex 0.174.0 and main (3ce8141a):

```
big_output: tool call error: tool call failed for `lab/big_output` Caused by: Transport closed
weather: tool call error: tool call failed for `lab/weather` Caused by: Transport closed
```

With `RUST_LOG=codex_rmcp_client=warn`, `codex.log` shows:

```
WARN codex_rmcp_client::bounded_stdio_transport: MCP stdio line exceeds 8388608 bytes (node); closing transport
```

Codex 0.172.0 (`CODEX=/path/to/0.172.0/codex ./run.sh 9000000`), or 0.174.0 with `-c features.mcp_connection_sharing=false`:

```
big_output: xxxxxxxxxxxxxxxxxxxx... (11984 chars)
weather: Oslo: 21C
```

`./run.sh 8000000` works on every version. A server on the v1 SDK (`@modelcontextprotocol/sdk`) is not affected: it goes through the legacy stdio path.
