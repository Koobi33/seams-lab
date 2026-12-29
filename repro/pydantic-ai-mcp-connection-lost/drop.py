"""Five runs share one entered agent. The MCP connection of one of them drops before its reply.

pip install "pydantic-ai-slim[mcp]" "mcp>=2.4,<3"
python drop.py           # as released
python drop.py --keep    # passes keep_open_on_network_error=True to mcp
"""
import asyncio
import functools
import logging
import sys
from importlib.metadata import version

import httpx2
import mcp.client.streamable_http as streamable_http

logging.disable(logging.CRITICAL)
if "--keep" in sys.argv:  # before FastMCP imports the function
    streamable_http.streamable_http_client = functools.partial(
        streamable_http.streamable_http_client, keep_open_on_network_error=True
    )

from mcp.server.mcpserver import MCPServer
from pydantic_ai import Agent
from pydantic_ai.mcp import MCPToolset
from pydantic_ai.messages import ModelResponse, TextPart, ToolCallPart, UserPromptPart
from pydantic_ai.models.function import FunctionModel

calendar = MCPServer("calendar")


@calendar.tool()
async def book(slot: str) -> str:
    await asyncio.sleep(1)
    return f"booked {slot}"


class DropSlot2(httpx2.ASGITransport):
    async def handle_async_request(self, request):
        if b"slot 2" in await request.aread():
            await asyncio.sleep(0.5)
            raise httpx2.ReadError("connection dropped", request=request)
        return await super().handle_async_request(request)


def model(messages, info):
    """Books what the user asked for, then repeats what the tool returned."""
    last = messages[-1].parts[-1]
    if isinstance(last, UserPromptPart):
        return ModelResponse(parts=[ToolCallPart("book", {"slot": last.content})])
    return ModelResponse(parts=[TextPart(f"{type(last).__name__}: {last.content}")])


async def main():
    print({name: version(name) for name in ("pydantic-ai-slim", "fastmcp-slim", "mcp")}, *sys.argv[1:])
    app = calendar.streamable_http_app(stateless_http=True, json_response=True)
    http = httpx2.AsyncClient(transport=DropSlot2(app=app))
    agent = Agent(FunctionModel(model), toolsets=[MCPToolset("http://127.0.0.1:8000/mcp", http_client=http)])

    async def run(slot):
        try:
            return (await agent.run(slot)).output
        except Exception as error:
            return f"run raised {type(error).__name__}: {error}"

    try:
        async with app.router.lifespan_context(app), agent:
            slots = [f"slot {n}" for n in range(5)]
            for slot, result in zip(slots, await asyncio.gather(*map(run, slots))):
                print(f"{slot}: {result}")
            print(f"a later run: {await run('slot 5')}")
    except Exception as error:
        print(f"leaving the block raised {type(error).__name__}: {error}")


asyncio.run(main())
