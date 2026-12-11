"""Connects Langflow's MCPStreamableHttpClient (lfx) to a server that pages tools/list."""
import asyncio, sys
from lfx.base.mcp.util import MCPStreamableHttpClient

async def main():
    url = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8768/mcp"
    client = MCPStreamableHttpClient()
    tools = await client.connect_to_server(url)
    print(f"connect_to_server returned {len(tools)} tools: {[t.name for t in tools]}")
    await client.disconnect()

asyncio.run(main())
