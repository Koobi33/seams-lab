# LangBot: MCP tools past the first `tools/list` page are dropped

`RuntimeMCPSession.refresh()` in `src/langbot/pkg/provider/tools/loaders/mcp.py` runs on every connect and calls `session.list_tools()` once, ignoring `nextCursor`. Resources and resource templates in the same method already follow the cursor. With a server that paginates `tools/list`, only the first page of tools reaches LangBot.

`server.py` is a stdio MCP server with no dependencies: 5 tools, 2 per page. `probe.py` connects a real `mcp` `ClientSession` to it, hands it to `RuntimeMCPSession` and calls `refresh()`.

```
cd <LangBot checkout> && uv sync
.venv/bin/python <this dir>/probe.py <this dir>/server.py
```

v4.12.3 (release) and master 241a85b, 2 of 2 runs each:

```
TOOLS ["tool_1", "tool_2"]
```

Expected: `tool_1` … `tool_5`.
