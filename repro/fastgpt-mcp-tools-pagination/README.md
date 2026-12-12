# FastGPT: MCP tools past the first `tools/list` page are dropped

`MCPClient.getTools` in `packages/service/core/app/mcp.ts` calls `client.listTools()` once and never sends `nextCursor` back, so an MCP tool set only gets a paginating server's first page.

`server.py` is a Streamable HTTP server (official Python SDK 1.x, low-level API) with 5 tools served 2 per page. `repro.test.ts` calls `new MCPClient({ url }).getTools()` inside FastGPT's own Vitest setup.

```
pip install "mcp<2" uvicorn
python server.py 8769 &                                   # 127.0.0.1:8769/mcp
cp repro.test.ts <FastGPT>/packages/service/test/core/app/mcpPagingRepro.test.ts
cd <FastGPT> && pnpm install
NODE_ENV=development MCP_URL=http://127.0.0.1:8769/mcp pnpm test packages/service/test/core/app/mcpPagingRepro.test.ts
```

`NODE_ENV=development` only lets the client reach the server on 127.0.0.1 (FastGPT blocks loopback URLs otherwise).

v4.18.1 (release) and main ff3ee99, 2 of 2 runs each:

```
getTools returned 2 tools: ["tool_1","tool_2"]
```

Expected: `getTools returned 5 tools: ["tool_1","tool_2","tool_3","tool_4","tool_5"]`.
