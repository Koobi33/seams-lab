"""Streamable HTTP MCP server (official Python SDK) with 5 tools and pages of 2 for tools/list."""
import sys
import uvicorn
from mcp.server.lowlevel import Server
from mcp.server.streamable_http_manager import StreamableHTTPSessionManager
import mcp.types as types

server = Server("paged")
TOOLS = [types.Tool(name=f"tool_{i}", description="test", inputSchema={"type": "object"}) for i in range(1, 6)]

@server.list_tools()
async def list_tools(request: types.ListToolsRequest) -> types.ListToolsResult:
    cursor = request.params.cursor if request.params else None
    start = int(cursor) if cursor else 0
    nxt = str(start + 2) if start + 2 < len(TOOLS) else None
    return types.ListToolsResult(tools=TOOLS[start:start + 2], nextCursor=nxt)

manager = StreamableHTTPSessionManager(app=server, json_response=True)

async def app(scope, receive, send):
    if scope["type"] == "lifespan":
        async with manager.run():
            while True:
                msg = await receive()
                if msg["type"] == "lifespan.startup":
                    await send({"type": "lifespan.startup.complete"})
                elif msg["type"] == "lifespan.shutdown":
                    await send({"type": "lifespan.shutdown.complete"})
                    return
    await manager.handle_request(scope, receive, send)

uvicorn.run(app, host="127.0.0.1", port=int(sys.argv[1]) if len(sys.argv) > 1 else 8768, log_level="warning")
