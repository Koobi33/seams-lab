# Pydantic AI: MCPToolset tool/resource cache never refreshes on 2026-07-28 servers that follow the spec

On the 2026-07-28 protocol a server sends `notifications/*/list_changed` only on a `subscriptions/listen`
stream the client opened. `MCPToolset` never opens one, so its `message_handler` never sees the
notification and `list_tools()` / `list_resources()` keep serving the first listing. A live
`client.list_tools()` on the same session sees the change.

```
pip install "pydantic-ai-slim[mcp]==2.79.0" "fastmcp==4.2.5"   # fastmcp only for the FastMCP server modes
npm install                                                     # repo root, for the TS SDK v2 server
python repro.py ts-stdio    # also: ts-http fastmcp-ctx fastmcp-notify sdk-notify sdk-session
```

Servers: `ts-*` is the seams-lab server on `@modelcontextprotocol/server` 2.4.0 (`../../server/server.ts`);
the rest are in `py_server.py`. Each adds a tool (or resource) and announces it the way that SDK documents.

## Before: pydantic-ai-slim 2.79.0 and main 50da6c41 (fastmcp-slim 4.2.5 and 4.1.8, mcp 2.3.0)

Same output on both, each run twice (`fastmcp-notify` needs FastMCP 4.2.5, so it ran with 4.2.5 only):

```
ts-stdio        2026-07-28  tools: toolset.list_tools() has late_tool=False, client.list_tools() has it=True; resources: new in toolset.list_resources()=0, in client.list_resources()=1
ts-http         2026-07-28  resources: new in toolset.list_resources()=0, in client.list_resources()=1
fastmcp-ctx     2026-07-28  tools: toolset.list_tools() has late_tool=True, client.list_tools() has it=True
fastmcp-notify  2026-07-28  tools: toolset.list_tools() has late_tool=False, client.list_tools() has it=True
sdk-notify      2026-07-28  tools: toolset.list_tools() has late_tool=False, client.list_tools() has it=True
sdk-session     2026-07-28  tools: toolset.list_tools() has late_tool=False, client.list_tools() has it=True
```

Only `fastmcp-ctx` works: FastMCP (4.1.8 and 4.2.5) still delivers `ctx.send_notification(...)` on the
request's own stream. TS SDK v2 (stdio router and HTTP handler), MCP Python SDK 2.x `MCPServer`
(`ctx.notify_tools_changed()`) and FastMCP 4.2.5 `server.notify_tools_changed()` deliver only to listen
streams. `sdk-session` (`ctx.session.send_tool_list_changed()`) is dropped by the Python SDK server itself
at this protocol version, so it stays False with any client.

## After: open `subscriptions/listen` in `MCPToolset` (local branch fix/list-changed-listen)

```
ts-stdio        2026-07-28  tools: toolset.list_tools() has late_tool=True, client.list_tools() has it=True; resources: new in toolset.list_resources()=1, in client.list_resources()=1
ts-http         2026-07-28  resources: new in toolset.list_resources()=1, in client.list_resources()=1
fastmcp-ctx     2026-07-28  tools: toolset.list_tools() has late_tool=True, client.list_tools() has it=True
fastmcp-notify  2026-07-28  tools: toolset.list_tools() has late_tool=True, client.list_tools() has it=True
sdk-notify      2026-07-28  tools: toolset.list_tools() has late_tool=True, client.list_tools() has it=True
sdk-session     2026-07-28  tools: toolset.list_tools() has late_tool=False, client.list_tools() has it=True
```

A FastMCP 4.1.8 server (advertises `listChanged: false`, answers listen with "Method not found") still
works through `fastmcp-ctx` with the fix: `SERVER_PYTHON=<venv with fastmcp==4.1.8>/bin/python python repro.py fastmcp-ctx`.

## Edge cases: pydantic/pydantic-ai#16397 (3c145eb) vs its base 31cff767

`edge_server.py` is an MCP Python SDK 2.3.0 `MCPServer` over stdio with middleware on `subscriptions/listen`;
`python edge.py <case>` drives it (fastmcp-slim 4.2.5). Two runs each, same output.

```
all         base: tools/resources/prompts stale    PR: all three fresh
end         base: stale                            PR: warns "listener ... ended", stops caching (silently added tool shows up)
refuse      base: no listen                        PR: connects in 0.4 s, warns, keeps caching
noack       base: no listen                        PR: connects in 5.4 s, warns with an empty reason, keeps caching
fastmcp418  both: listChanged=false, no listen request, no warning, ctx.send_notification still refreshes
```

Normal exit and re-enter leave no tasks and no warnings (`python -X dev`); a killed server gives the
"ended unexpectedly" warning and drops the cache.
