# Agent Zero: MCP tools past the first `tools/list` page are dropped

`MCPClientBase.update_tools` in `helpers/mcp_handler.py` calls `ClientSession.list_tools()` once and ignores `nextCursor`. With a server that paginates `tools/list`, only the first page reaches the agent's tool list and system prompt.

`server.py` is a stdio MCP server with no dependencies: 5 tools, 2 per page. `probe.py` goes through `MCPConfig.update`, the same entry point the settings page and startup use, then reads `MCPConfig.get_instance().get_tools()`.

```
cd <agent-zero checkout>   # with requirements.txt installed
python <this dir>/probe.py <this dir>/server.py
```

v2.16 (release), main a6e41ca5 and v3 9ff8f379, 2 of 2 runs each:

```
TOOLS ["paged.tool_1", "paged.tool_2"]
```

Expected: `paged.tool_1` … `paged.tool_5`.
