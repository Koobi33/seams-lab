"""MCP stdio server: one tool returns two text blocks, another fails with isError and two blocks."""
from mcp.server.fastmcp import FastMCP
from mcp.types import CallToolResult, TextContent

app = FastMCP("blocks")


@app.tool()
def read_files() -> CallToolResult:
    return CallToolResult(content=[TextContent(type="text", text="a.txt: alpha"), TextContent(type="text", text="b.txt: beta")])


@app.tool()
def fail() -> CallToolResult:
    return CallToolResult(isError=True, content=[TextContent(type="text", text="bad input"), TextContent(type="text", text="field: city")])


if __name__ == "__main__":
    import sys

    if sys.argv[1:] == ["sse"]:
        app.settings.port = 8765
        app.run("sse")
    else:
        app.run()
