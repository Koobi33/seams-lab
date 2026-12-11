"""Streamable HTTP MCP server (official SDK) that prints the MCP-Protocol-Version header of every request."""
import sys, uvicorn
from mcp.server.fastmcp import FastMCP
mcp = FastMCP("hdr", stateless_http=False)
@mcp.tool()
def ping() -> str:
    return "pong"
app = mcp.streamable_http_app()
async def log_headers(scope, receive, send):
    if scope["type"] == "http":
        h = dict(scope["headers"])
        print(f"{scope['method']:6} MCP-Protocol-Version={h.get(b'mcp-protocol-version', b'<missing>').decode()}", flush=True)
    await app(scope, receive, send)
uvicorn.run(log_headers, host="127.0.0.1", port=int(sys.argv[1]) if len(sys.argv) > 1 else 8766, log_level="warning")
