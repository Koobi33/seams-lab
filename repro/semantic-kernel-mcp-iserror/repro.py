"""Semantic Kernel MCPStdioPlugin: a tool result with isError=true comes back as an ordinary result.

    pip install "semantic-kernel[mcp]"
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

from semantic_kernel.connectors.mcp import MCPStdioPlugin


async def main():
    async with MCPStdioPlugin(name="lab", command=sys.executable, args=[__file__, "server"]) as plugin:
        try:
            result = await plugin.call_tool("charge", amount=10)
            print("returned as a normal result:", [str(c) for c in result])
        except Exception as e:
            print(f"raised {type(e).__name__}: {e}")


asyncio.run(main())
