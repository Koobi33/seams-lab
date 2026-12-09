"""openai-agents (Python): the Streamable HTTP server restarts and answers 404 for the old session id.

Spec 2025-11-25 basic/transports (session management, item 4): on 404 for a request carrying MCP-Session-Id
the client MUST start a new session. Mirrors probes/openai-agents-js/session404.ts: raw MCPServerStreamableHttp.call_tool.
  .venv-py/bin/python probes/openai-agents-py-session404.py
"""
import asyncio
import importlib.metadata
import os
import socket
import subprocess
import time

from agents.mcp import MCPServerStreamableHttp

PORT = 41998
LAB = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CMD = [f"{LAB}/node_modules/.bin/tsx", f"{LAB}/server/server-v1.ts", "--port", str(PORT)]


def listening():
    try:
        socket.create_connection(("127.0.0.1", PORT), timeout=0.2).close()
        return True
    except OSError:
        return False


def start():
    p = subprocess.Popen(CMD, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    for _ in range(100):
        if listening():
            return p
        time.sleep(0.1)
    raise RuntimeError("server did not start")


def stop(p):
    try:
        os.killpg(p.pid, 9)  # tsx runs node as a child
    except OSError:
        pass
    p.wait()
    while listening():
        time.sleep(0.1)


async def main():
    print("openai-agents", importlib.metadata.version("openai-agents"), "mcp", importlib.metadata.version("mcp"))
    srv = start()
    mcp = MCPServerStreamableHttp({"url": f"http://127.0.0.1:{PORT}/mcp"}, name="lab")
    await mcp.connect()

    async def call(label):
        try:
            r = await mcp.call_tool("echo", {"text": label})
            print(label, "ok", r.content[0].text if r.content else r)
        except Exception as e:
            print(label, "threw", type(e).__name__, str(e)[:200])

    try:
        await call("before")
        stop(srv)
        srv = start()
        await call("after-0")
        await call("after-1")
    finally:
        await mcp.cleanup()
        stop(srv)


asyncio.run(main())
