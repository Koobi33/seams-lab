# Same scenario on mcp 2.x, for contrast (2.x API: Client, MCPServer, MCPError).
import time

import anyio
from mcp import Client, MCPError
from mcp.server.mcpserver import MCPServer

server = MCPServer("repro")


@server.tool()
async def slow() -> str:
    t0 = time.monotonic()
    try:
        await anyio.sleep(3)
        print(f"tool finished after {time.monotonic() - t0:.1f}s")
    except anyio.get_cancelled_exc_class():
        print(f"tool cancelled after {time.monotonic() - t0:.1f}s")
        raise
    return "done"


async def main():
    async with Client(server) as client:
        try:
            await client.call_tool("slow", {}, read_timeout_seconds=1)
        except MCPError as e:
            print(f"client: {e}")
        await anyio.sleep(3)


anyio.run(main)
