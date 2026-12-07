"""stdio MCP server built with MCP Python SDK 1.x FastMCP: one tool, no `logging` capability."""
from mcp.server.fastmcp import FastMCP

server = FastMCP('no-logging')


@server.tool()
def echo(text: str) -> str:
    return text


server.run()
