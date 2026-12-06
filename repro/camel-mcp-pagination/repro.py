# pip install camel-ai && npm install && python repro.py
import asyncio, os, pathlib
from camel.utils.mcp_client import create_mcp_client

async def main():
    server = str(pathlib.Path(__file__).with_name("server.mjs"))
    client = create_mcp_client({"command": "node", "args": [server], "env": dict(os.environ)})
    await client.__aenter__()
    try:
        print("tools the agent gets:", [t.get_function_name() for t in client.get_tools()])
    finally:
        await client.__aexit__(None, None, None)

asyncio.run(main())
