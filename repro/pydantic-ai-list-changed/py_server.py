"""Python MCP servers whose add_tool tool registers late_tool and announces it.

python py_server.py <mode>, stdio. Modes:
  fastmcp-ctx      FastMCP: ctx.send_notification(ToolListChangedNotification()) inside the call
  fastmcp-notify   FastMCP 4.2.5+: await mcp.notify_tools_changed() (its documented 2026-07-28 way)
  sdk-notify       MCP Python SDK 2.x MCPServer: await ctx.notify_tools_changed() (its documented way)
  sdk-session      MCP Python SDK 2.x MCPServer: await ctx.session.send_tool_list_changed() inside the call
"""
import sys

mode = sys.argv[1]


def late_tool() -> str:
    return 'late tool ran'


if mode.startswith('fastmcp'):
    import mcp_types
    from fastmcp import Context, FastMCP

    server = FastMCP('lab')

    @server.tool
    async def add_tool(ctx: Context) -> str:
        server.tool(late_tool)
        if mode == 'fastmcp-ctx':
            await ctx.send_notification(mcp_types.ToolListChangedNotification())
        else:
            await server.notify_tools_changed()
        return 'late_tool registered'

    server.run(show_banner=False)
else:
    from mcp.server import MCPServer
    from mcp.server.mcpserver import Context

    server = MCPServer('lab')

    @server.tool()
    async def add_tool(ctx: Context) -> str:
        server.add_tool(late_tool)
        if mode == 'sdk-notify':
            await ctx.notify_tools_changed()
        else:
            await ctx.session.send_tool_list_changed()
        return 'late_tool registered'

    server.run()
