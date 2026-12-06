# CAMEL: MCP tools on later pages of `tools/list` are never loaded

```
pip install camel-ai
npm install
python repro.py
```

The server answers `tools/list` in two pages (`nextCursor: "page2"`); `second_page_tool` is only on page 2.

camel-ai 0.2.90 and master (89b29497):

```
tools the agent gets: ['first_page_tool']
```

`MCPClient` calls `session.list_tools()` once, when connecting and in `list_mcp_tools()`, and never passes the cursor. Following `nextCursor` until it's empty:

```
tools the agent gets: ['first_page_tool', 'second_page_tool']
```
