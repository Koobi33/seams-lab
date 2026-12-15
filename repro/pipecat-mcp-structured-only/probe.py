import asyncio, sys
from mcp import StdioServerParameters
from pipecat.services.mcp_service import MCPClient
async def main():
    c = MCPClient(StdioServerParameters(command=sys.executable, args=[sys.argv[1]]))
    async with c:
        out = await c._call_tool_text("get_weather", {})
        print("MODEL SEES:", repr(out))
asyncio.run(main())
