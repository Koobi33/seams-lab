"""CrewAI MCPClient retries tools/call after a timeout: does a slow side-effect tool run more than once?
Usage: .venv-crew/bin/python probes/crewai-retry-dup.py"""
import asyncio, os, sys, tempfile

LOG = os.path.join(tempfile.mkdtemp(), "executions.log")
if sys.argv[1:2] == ["server"]:
    from mcp.server.fastmcp import FastMCP
    mcp = FastMCP("lab")

    @mcp.tool()
    async def send_email(to: str) -> str:
        """Side effect: one call should send one email."""
        with open(sys.argv[2], "a") as f:
            f.write(f"sent to {to}\n")
        await asyncio.sleep(3)  # slow provider
        return "sent"

    mcp.run()
    sys.exit()

from crewai.mcp import MCPClient
from crewai.mcp.transports.stdio import StdioTransport


async def main():
    client = MCPClient(StdioTransport(command=sys.executable, args=[__file__, "server", LOG]), execution_timeout=2)
    await client.connect()
    try:
        r = await client.call_tool_result("send_email", {"to": "alice@example.com"})
        print("call returned:", r)
    except Exception as e:
        print(f"call raised {type(e).__name__}: {e}")
    await asyncio.sleep(4)
    await client.disconnect()
    lines = open(LOG).read().splitlines() if os.path.exists(LOG) else []
    print(f"server executed send_email {len(lines)} time(s) for one call")


asyncio.run(main())
