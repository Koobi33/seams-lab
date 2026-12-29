"""Five calls share one MCPServerStreamableHttp. The connection of one of them drops before its reply.

pip install openai-agents "mcp>=2.4,<3"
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
from agents.mcp import MCPServerStreamableHttp
from mcp.server.mcpserver import MCPServer

logging.disable(logging.CRITICAL)
if "--keep" in sys.argv:
    streamable_http.streamable_http_client = functools.partial(
        streamable_http.streamable_http_client, keep_open_on_network_error=True
    )

calendar = MCPServer("calendar")


@calendar.tool()
async def book(slot: int) -> str:
    await asyncio.sleep(1)
    return f"booked slot {slot}"


class DropSlot2(httpx2.ASGITransport):
    async def handle_async_request(self, request):
        if b'"slot":2' in (await request.aread()).replace(b" ", b""):
            await asyncio.sleep(0.5)
            raise httpx2.ReadError("connection dropped", request=request)
        return await super().handle_async_request(request)


async def main():
    print("openai-agents", version("openai-agents"), "mcp", version("mcp"), *sys.argv[1:])
    app = calendar.streamable_http_app(stateless_http=True, json_response=True)

    def http_client(headers=None, timeout=None, auth=None):
        return httpx2.AsyncClient(transport=DropSlot2(app=app), headers=headers, timeout=timeout, auth=auth)

    async def call(slot):
        try:
            return (await server.call_tool("book", {"slot": slot})).content[0].text
        except Exception as error:
            return f"{type(error).__name__}: {error}"

    params = {"url": "http://127.0.0.1:8000/mcp", "httpx_client_factory": http_client}
    async with app.router.lifespan_context(app), MCPServerStreamableHttp(params=params) as server:
        for slot, result in enumerate(await asyncio.gather(*map(call, range(5)))):
            print(f"slot {slot}: {result}")
        print(f"a later call: {await call(5)}")


asyncio.run(main())
