# AutoGPT: MCP tools past the first `tools/list` page are dropped

`MCPClient.list_tools` in `autogpt_platform/backend/backend/blocks/mcp/client.py` sends one `tools/list` and ignores `nextCursor`, so the MCP block and anything else using it only sees a paginating server's first page.

`server.py` is a Streamable HTTP server (official Python SDK, low-level API) with 5 tools served 2 per page. `repro.py` calls `MCPClient.initialize()` and `list_tools()`; it loads the client module without running `backend/blocks/__init__.py` and stubs `prisma.Json` and `helpers.normalize_mcp_url`, which the module imports but this path does not use.

```
pip install "mcp<2" uvicorn aiohttp idna pydantic pydantic-settings python-dotenv orjson fastapi jsonschema
python server.py &      # 127.0.0.1:8768/mcp
TRUST_ENDPOINTS_FOR_REQUESTS='["http://127.0.0.1:8768"]' AUTOGPT_BACKEND=<AutoGPT>/autogpt_platform/backend python repro.py
```

AutoGPT dev (3f3355d) and master (985cf6eeb, same `list_tools`), 2 of 2 runs:

```
list_tools returned 2 tools: ['tool_1', 'tool_2']
```

Expected: `list_tools returned 5 tools: ['tool_1', 'tool_2', 'tool_3', 'tool_4', 'tool_5']`.
