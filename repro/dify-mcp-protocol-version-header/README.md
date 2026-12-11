# Dify: the MCP client never sends `MCP-Protocol-Version` on Streamable HTTP

Since protocol 2025-06-18 the client MUST send `MCP-Protocol-Version: <negotiated version>` on every HTTP request after `initialize`. Dify's own client (`api/core/mcp`) negotiates 2025-11-25 and then sends no such header, so a server falls back to treating it as 2025-03-26.

`server.py` is a Streamable HTTP server (official Python SDK) that prints the header of each request. `repro.py` lists tools and calls one through Dify's `MCPClient`; `stubs/` replaces the three app imports (`configs`, `graphon`) the client module pulls in.

```
pip install "mcp<2" uvicorn httpx httpx-sse sseclient-py pydantic flask
python server.py &
DIFY_API=<dify checkout>/api python repro.py
```

Dify 1.21.0 and main (8394eb1, `api/core/mcp` identical), 2 of 2 runs:

```
POST   MCP-Protocol-Version=<missing>     (initialize)
POST   MCP-Protocol-Version=<missing>     (notifications/initialized)
GET    MCP-Protocol-Version=<missing>
POST   MCP-Protocol-Version=<missing>     (tools/list)
POST   MCP-Protocol-Version=<missing>     (tools/call)
DELETE MCP-Protocol-Version=<missing>
```

Expected: every request after `initialize` carries `MCP-Protocol-Version: 2025-11-25`.
