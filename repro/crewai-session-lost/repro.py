"""CrewAI MCPClient stays broken after a Streamable HTTP MCP server restarts.

The server (python-sdk, the mcp 1.x that CrewAI installs) forgets the session and answers the old
session id with HTTP 404. The MCP spec says the client must then start a new session.

    pip install crewai
    python repro.py
"""
import asyncio
import subprocess
import sys
import time
import urllib.error
import urllib.request

PORT = 3399

if sys.argv[1:] == ["server"]:
    from mcp.server.fastmcp import FastMCP

    mcp = FastMCP("lab", port=PORT)

    @mcp.tool()
    def echo(text: str) -> str:
        return text

    mcp.run(transport="streamable-http")
    sys.exit()

from crewai.mcp import MCPClient
from crewai.mcp.transports.http import HTTPTransport


def start_server():
    proc = subprocess.Popen([sys.executable, __file__, "server"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{PORT}/mcp", timeout=0.2)
        except urllib.error.HTTPError:
            return proc  # up: it rejects a bare GET
        except OSError:
            time.sleep(0.2)
    raise RuntimeError("server did not start")


async def call(client, label):
    try:
        print(f"{label}:", await client.call_tool("echo", {"text": label}))
    except Exception as e:
        print(f"{label}: {type(e).__name__}: {e}")


async def main():
    server = start_server()
    client = MCPClient(HTTPTransport(url=f"http://127.0.0.1:{PORT}/mcp"))
    await client.connect()
    await call(client, "before restart")
    server.kill()
    server.wait()
    server = start_server()  # same URL, the old session is gone
    await call(client, "after restart #1")
    await call(client, "after restart #2")
    server.kill()


asyncio.run(main())
