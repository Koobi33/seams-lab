# smolagents MCPClient (mcpadapt): a server that fails to start costs 30 s and the error is replaced by a timeout

If the stdio server command doesn't exist or the server exits during startup, `MCPClient(...)` blocks for
`connect_timeout` (30 s) and raises `TimeoutError: Couldn't connect to the MCP server after 30 seconds`. The real
error (FileNotFoundError, server exit) only goes to stderr through the thread excepthook. The MCP Python SDK fails at
once with the real error.

```
pip install "smolagents[mcp]" "mcp<2"
python repro.py nonexistent exits   # smolagents MCPClient
python sdk.py                       # MCP Python SDK, same servers
```

smolagents 1.26.0 and main d70f95e, mcpadapt 0.1.20, mcp 1.30.0:

```
nonexistent 30.0s TimeoutError Couldn't connect to the MCP server after 30 seconds
exits 30.0s TimeoutError Couldn't connect to the MCP server after 30 seconds
---
nonexistent 0.0s FileNotFoundError [Errno 2] No such file or directory: '/nonexistent-mcp-server'
exits 0.0s McpError Connection closed
```

Cause: mcpadapt `src/mcpadapt/core.py` `MCPAdapt.start()` waits on `self.ready` (set only on success) and never checks
whether the loop thread already died. smolagents users hit this as
huggingface/smolagents#1164 and #1186 (closed after the real cause was found above the timeout in the log).
