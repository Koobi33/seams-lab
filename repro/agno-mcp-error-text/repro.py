"""Agno MCPTools: a failed MCP tool call reaches the model as the repr of the content blocks.

    pip install agno mcp
    python repro.py
"""
import asyncio
import sys

if sys.argv[1:] == ["server"]:
    from mcp.server.mcpserver import MCPServer
    from mcp.types import CallToolResult, TextContent

    server = MCPServer("lab")

    @server.tool()
    def charge(amount: int) -> CallToolResult:
        # A tool that fails the MCP way: a normal result with isError set.
        return CallToolResult(content=[TextContent(type="text", text="card declined: insufficient funds")], is_error=True)

    server.run()
    sys.exit()

from agno.tools.mcp import MCPTools


async def main():
    tools = MCPTools(command=f"{sys.executable} {__file__} server")
    await tools.connect()
    result = await tools.functions["charge"].entrypoint(amount=10)
    print("what the model gets:", result.content)
    await tools.close()


asyncio.run(main())
