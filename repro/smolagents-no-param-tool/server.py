"""MCP server with the no-parameter tool from the MCP spec (2025-11-25, server/tools, "Tool with no parameters")."""
import datetime

import anyio
import mcp.types as types
from mcp.server.lowlevel import Server
from mcp.server.stdio import stdio_server

server = Server("clock")


@server.list_tools()
async def list_tools():
    return [
        types.Tool(
            name="get_current_time",
            description="Returns the current server time",
            inputSchema={"type": "object", "additionalProperties": False},
        ),
        types.Tool(
            name="echo",
            description="Echo a message",
            inputSchema={"type": "object", "properties": {"msg": {"type": "string"}}, "required": ["msg"]},
        ),
    ]


@server.call_tool()
async def call_tool(name, arguments):
    text = datetime.datetime.now().isoformat() if name == "get_current_time" else arguments["msg"]
    return [types.TextContent(type="text", text=text)]


async def main():
    async with stdio_server() as (read, write):
        await server.run(read, write, server.create_initialization_options())


anyio.run(main)
