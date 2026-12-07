# Pydantic AI: `MCPToolset(log_level=...)` fails to connect to servers without the `logging` capability

On a 2025-era (handshake) session `MCPToolset.__aenter__` sends `logging/setLevel` whenever `log_level`
is set, without checking `capabilities.logging`. A server that does not declare it answers
`-32601 Method not found` and the toolset never connects. MCP 2025-11-25 lifecycle: both parties MUST
"only use capabilities that were successfully negotiated".

The server is MCP Python SDK 1.x `FastMCP` (no `logging` capability by default), the client
pydantic-ai-slim with FastMCP.

```
python -m venv srv && srv/bin/pip install "mcp<2"
pip install "pydantic-ai-slim[mcp]==2.79.0"
SERVER_PYTHON=srv/bin/python python repro.py
```

## Result: pydantic-ai-slim 2.79.0 (fastmcp-slim 4.2.5) and main d23bdae4a (fastmcp-slim 4.1.8), server mcp 1.30.0

Two runs on each, same output:

```
log_level=None: ok, 1 tool(s)
log_level=warning: MCPError: Method not found
```

Code: `pydantic_ai_slim/pydantic_ai/mcp.py:1518` calls `set_logging_level` in the non-modern branch with
no capability check.
