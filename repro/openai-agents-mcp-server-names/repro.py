"""Tool names of two MCP servers, with and without the other one connected."""

import asyncio
import logging
import sys

from agents import Agent, RunContextWrapper
from agents.mcp import MCPServerManager, MCPServerStdio
from mcp.server.mcpserver import MCPServer

if sys.argv[1:] == ["serve"]:
    books = MCPServer("books")

    @books.tool()
    def pay_bill(bill: str) -> str:
        """Pays an open bill"""
        return f"paid {bill}"

    books.run()
    sys.exit()

UP = {"command": sys.executable, "args": [__file__, "serve"]}
DOWN = {"command": "false"}


async def show(title, first, second):
    servers = [MCPServerStdio(params, name=name) for name, params in (first, second)]
    async with MCPServerManager(servers) as manager:
        agent = Agent(
            name="desk",
            mcp_servers=manager.active_servers,
            mcp_config={"include_server_in_tool_names": True},
        )
        for tool in await agent.get_all_tools(RunContextWrapper(None)):
            print(f"{title}: {tool.name} ({tool.description})")


async def main():
    logging.disable(logging.ERROR)  # the manager logs every server that is down
    for tokyo, osaka in ("tokyo", "osaka"), ("東京", "大阪"):
        await show("both connected", (tokyo, UP), (osaka, UP))
        await show(f"only {tokyo}", (tokyo, UP), (osaka, DOWN))
        await show(f"only {osaka}", (tokyo, DOWN), (osaka, UP))
        print()


asyncio.run(main())
