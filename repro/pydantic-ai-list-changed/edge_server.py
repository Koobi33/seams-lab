"""Live stdio MCPServer (MCP Python SDK 2.x) for MCPToolset listen edge cases.
modes: all (adds tool+resource+prompt, ctx.notify_*_changed), end (end_listen tool closes the listen stream
gracefully), refuse (listen -> INTERNAL_ERROR), mnf (listen -> Method not found), noack (listen never answered)."""
import sys
from typing import Any

import anyio
import mcp_types
from mcp.server import MCPServer
from mcp.server.mcpserver import Context
from mcp.shared.exceptions import MCPError

mode = sys.argv[1]
server = MCPServer('edge')
scopes: list = []  # the open listen handler's cancel scope


async def mw(ctx: Any, call_next: Any) -> Any:
    if ctx.method != 'subscriptions/listen':
        return await call_next(ctx)
    if mode == 'refuse':
        raise MCPError(code=mcp_types.INTERNAL_ERROR, message='Subscription limit reached')
    if mode == 'mnf':
        raise MCPError(code=mcp_types.METHOD_NOT_FOUND, message='Method not found')
    if mode == 'noack':
        await anyio.sleep_forever()
    scope = anyio.CancelScope()
    scopes.append(scope)
    with scope:
        return await call_next(ctx)
    return {}  # result = graceful close of the stream


server.middleware.append(mw)


@server.tool()
def first_tool() -> str:
    return 'first'


@server.resource('res://first')
def first_resource() -> str:
    return 'first'


@server.prompt()
def first_prompt() -> str:
    return 'first'


def late_tool() -> str:
    return 'late'


def late_resource() -> str:
    return 'late'


def late_prompt() -> str:
    return 'late'


@server.tool()
async def add_all(ctx: Context) -> str:
    server.add_tool(late_tool)
    server.resource('res://late')(late_resource)
    server.prompt()(late_prompt)
    await ctx.notify_tools_changed()
    await ctx.notify_resources_changed()
    await ctx.notify_prompts_changed()
    return 'added'


@server.tool()
def add_tool_silently() -> str:
    server.add_tool(late_tool)
    return 'added, no notification'


@server.tool()
async def end_listen() -> str:
    for scope in scopes:
        scope.cancel()
    return 'listen stream closed'


server.run()
