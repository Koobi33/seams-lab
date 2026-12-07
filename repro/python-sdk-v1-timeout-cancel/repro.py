import time
from datetime import timedelta

import anyio
import mcp.types as types
from mcp.server.lowlevel.server import Server
from mcp.shared.exceptions import McpError
from mcp.shared.memory import create_connected_server_and_client_session

server = Server("repro")


@server.list_tools()
async def list_tools():
    return [types.Tool(name="slow", inputSchema={"type": "object"})]


@server.call_tool()
async def call_tool(name, args):
    t0 = time.monotonic()
    try:
        await anyio.sleep(3)
        print(f"tool finished after {time.monotonic() - t0:.1f}s")
    except anyio.get_cancelled_exc_class():
        print(f"tool cancelled after {time.monotonic() - t0:.1f}s")
        raise
    return [types.TextContent(type="text", text="done")]


async def main():
    async with create_connected_server_and_client_session(server) as session:
        try:
            await session.call_tool("slow", {}, read_timeout_seconds=timedelta(seconds=1))
        except McpError as e:
            print(f"client: {e}")
        await anyio.sleep(3)


anyio.run(main)
