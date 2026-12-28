# Pydantic AI: `MCPToolset` never reconnects while it is held

A service keeps its agent entered (`async with agent:`), the MCP server goes away during one tool call and comes back. With `pydantic-ai-slim` 2.84.0 every later run fails until the block is left and entered again.

```
pip install "pydantic-ai-slim[mcp]==2.84.0" "mcp>=2.3,<3"
python repro.py http
python repro.py stdio
```

No API key is needed, the model is a local function.

`http`, server restarted on the same address:

```
before           ToolReturnPart: pid 95339
server is down   ToolReturnPart: Connection closed
back, run 1      run raised ConnectError: All connection attempts failed
back, run 2      run raised ConnectError: All connection attempts failed
leaving          async with agent raised ConnectError: All connection attempts failed
re-entered       ToolReturnPart: pid 95340
```

`stdio`, server process killed:

```
before           ToolReturnPart: pid 95359
server is down   ToolReturnPart: Connection closed
back, run 1      ToolReturnPart: Connection closed
back, run 2      ToolReturnPart: Connection closed
re-entered       ToolReturnPart: pid 95361
```

Tested with fastmcp-slim 4.2.11 and mcp 2.4.1 on Python 3.13, same result on main at e7fee2aed.
