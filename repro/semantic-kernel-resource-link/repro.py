# pip install semantic-kernel mcp && npm install && python repro.py
import asyncio, pathlib
from semantic_kernel.connectors.mcp import MCPStdioPlugin

async def main():
    server = str(pathlib.Path(__file__).with_name("server.mjs"))
    async with MCPStdioPlugin(name="lab", command="node", args=[server]) as plugin:
        try:
            result = await plugin.call_tool("find_doc")
            print("call_tool returned:", [type(c).__name__ for c in result])
        except Exception as e:
            print("call_tool raised:", type(e).__name__, e, "| cause:", repr(e.__cause__)[:200])

asyncio.run(main())
