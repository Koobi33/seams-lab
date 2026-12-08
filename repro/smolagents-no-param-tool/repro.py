import sys
from pathlib import Path

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

from smolagents import MCPClient

params = StdioServerParameters(command=sys.executable, args=[str(Path(__file__).with_name("server.py"))])


async def raw_sdk():
    async with stdio_client(params) as (r, w), ClientSession(r, w) as s:
        await s.initialize()
        tools = (await s.list_tools()).tools
        print("mcp SDK lists:", [t.name for t in tools])
        print("mcp SDK calls get_current_time:", (await s.call_tool("get_current_time", {})).content[0].text)


import anyio

anyio.run(raw_sdk)

try:
    with MCPClient(params, structured_output=False) as tools:
        print("smolagents tools:", [t.name for t in tools])
        print("get_current_time():", tools[0]())
except Exception as e:
    print(f"smolagents MCPClient: {type(e).__name__}: {e}")
