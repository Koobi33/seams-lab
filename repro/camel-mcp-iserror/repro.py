"""CAMEL MCPClient tools hand a tool result with isError=true to the agent as an ordinary result.

    pip install camel-ai "mcp<2"
    python repro.py
"""
import asyncio
import sys

if sys.argv[1:] == ["server"]:
    from mcp.server.fastmcp import FastMCP
    from mcp.types import CallToolResult, TextContent

    mcp = FastMCP("lab")

    @mcp.tool()
    def charge(amount: int) -> CallToolResult:
        # A tool that fails the MCP way: a normal result with isError set.
        return CallToolResult(content=[TextContent(type="text", text="card declined: insufficient funds")], isError=True)

    mcp.run()
    sys.exit()

from camel.utils.mcp_client import create_mcp_client


async def main():
    async with create_mcp_client({"command": sys.executable, "args": [__file__, "server"]}) as client:
        tool = next(t for t in client.get_tools() if t.get_function_name() == "charge")
        # ChatAgent._aexecute_tool runs tool.func.async_call; its return value goes to the model.
        try:
            result = await tool.func.async_call(amount=10)
            print("returned as a normal result:", repr(result))
        except Exception as e:
            print(f"raised {type(e).__name__}: {e}")


asyncio.run(main())
