# pip install llama-index-tools-mcp && npm install && python repro.py
import asyncio, pathlib
from llama_index.tools.mcp import BasicMCPClient, McpToolSpec

async def main():
    server = str(pathlib.Path(__file__).with_name("server.mjs"))
    spec = McpToolSpec(BasicMCPClient("node", args=[server]), include_resources=True)
    print("tools the agent gets:", [t.metadata.name for t in await spec.to_tool_list_async()])

asyncio.run(main())
