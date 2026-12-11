# Langflow: MCP tools past the first `tools/list` page are dropped

`_PooledSessionClient._list_tools` in `src/lfx/src/lfx/base/mcp/util.py` calls `session.list_tools()` once and never sends `nextCursor` back, so the MCP Tools component (stdio and Streamable HTTP/SSE) only gets a paginating server's first page.

`server.py` is a Streamable HTTP server (official Python SDK, low-level API) with 5 tools served 2 per page. `repro.py` calls `MCPStreamableHttpClient().connect_to_server(url)`.

```
pip install "lfx==1.14.0" uvicorn          # or: pip install -e <langflow>/src/lfx
python server.py &                          # 127.0.0.1:8768/mcp
LANGFLOW_SSRF_ALLOWED_HOSTS=127.0.0.1 python repro.py
```

lfx 1.14.0 (release) and main cd11f71, 2 of 2 runs each:

```
connect_to_server returned 2 tools: ['tool_1', 'tool_2']
```

Expected: `connect_to_server returned 5 tools: ['tool_1', 'tool_2', 'tool_3', 'tool_4', 'tool_5']`.
