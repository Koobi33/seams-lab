# pip install semantic-kernel mcp && npm install && python repro.py
import asyncio, pathlib
from semantic_kernel.connectors.mcp import MCPStdioPlugin
from semantic_kernel.functions import KernelPlugin

async def main():
    server = str(pathlib.Path(__file__).with_name("server.mjs"))
    async with MCPStdioPlugin(name="lab", command="node", args=[server]) as plugin:
        print("kernel functions:", sorted(KernelPlugin.from_object("lab", plugin).functions))

asyncio.run(main())
