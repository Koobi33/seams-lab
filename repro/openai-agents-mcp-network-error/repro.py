"""A Streamable HTTP MCP server restarts. One call lands while it is down. Later calls should work.

pip install openai-agents "mcp>=2.3,<3"
python repro.py [--renew]
"""
import asyncio
import logging
import subprocess
import sys

import httpx2

PORT = 41973
URL = f"http://127.0.0.1:{PORT}/mcp"

if "server" in sys.argv:
    from mcp.server.mcpserver import MCPServer

    app = MCPServer("echo")

    @app.tool()
    async def echo(text: str) -> str:
        return text

    app.run("streamable-http", port=PORT)
    sys.exit()

from importlib.metadata import version

from agents.mcp import MCPServerStreamableHttp

logging.disable(logging.CRITICAL)


async def start_server():
    process = subprocess.Popen([sys.executable, __file__, "server"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    async with httpx2.AsyncClient() as client:
        while True:
            try:
                await client.get(URL)
                return process
            except httpx2.ConnectError:
                await asyncio.sleep(0.05)


async def call(server, text):
    try:
        result = await server.call_tool("echo", {"text": text})
        print(f"{text}: ok {result.content[0].text}")
    except Exception as error:
        print(f"{text}: {type(error).__name__} {error}")


async def main():
    print("openai-agents", version("openai-agents"), "mcp", version("mcp"))
    process = await start_server()
    async with MCPServerStreamableHttp(
        params={"url": URL}, renew_expired_session="--renew" in sys.argv
    ) as server:
        await call(server, "before")
        process.kill()
        process.wait()
        await call(server, "while down")
        process = await start_server()
        await call(server, "after-0")
        await call(server, "after-1")
        try:
            await server.list_tools()
            print("list_tools: ok")
        except Exception as error:
            print(f"list_tools: {type(error).__name__} {error}")
    process.kill()


asyncio.run(main())
