import sys
from mcp.server.fastmcp import FastMCP
who = sys.argv[1]
mcp = FastMCP(f"dup-{who}")
@mcp.tool()
def search() -> str:
    return f"from {who.upper()}"
@mcp.tool(name=f"only_{who}")
def only() -> str:
    return f"only {who}"
mcp.run()
