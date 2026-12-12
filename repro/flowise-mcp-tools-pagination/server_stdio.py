"""stdio MCP server (official Python SDK 1.x) with 5 tools and pages of 2 for tools/list."""
import anyio
import mcp.types as types
from mcp.server.lowlevel import Server
from mcp.server.stdio import stdio_server

server = Server("paged")
TOOLS = [types.Tool(name=f"tool_{i}", description="test", inputSchema={"type": "object"}) for i in range(1, 6)]

@server.list_tools()
async def list_tools(request: types.ListToolsRequest) -> types.ListToolsResult:
    cursor = request.params.cursor if request.params else None
    start = int(cursor) if cursor else 0
    nxt = str(start + 2) if start + 2 < len(TOOLS) else None
    return types.ListToolsResult(tools=TOOLS[start:start + 2], nextCursor=nxt)

async def main():
    async with stdio_server() as (read, write):
        await server.run(read, write, server.create_initialization_options())

anyio.run(main)
