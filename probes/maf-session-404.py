"""Agent Framework: a Streamable HTTP server restarts, the old session id gets 404 + JSON-RPC "Session not found".

Spec 2025-11-25 basic/transports (session management, item 4): on 404 for a request carrying MCP-Session-Id the client
MUST start a new session. MCPTool has recovery for this, but _is_connection_loss only matches the text "session
terminated"; the mcp 2.x client surfaces the server's own JSON-RPC error body instead, and both SDK servers
(Python streamable_http_manager, TypeScript webStandardStreamableHttp) answer "Session not found".
Default: server/server-v1.ts (TypeScript SDK v1, a 2025-11-25 era server). With --py, a Python SDK server
(2026-07-28 era): there MAF does recover, through its subscriptions/listen stream reopening, not through call_tool.
  .venv-maf/bin/python probes/maf-session-404.py [--py] [--agent]
"""
import asyncio
import os
import socket
import subprocess
import sys
import time

PORT = 8771
SERVER = f'''
from mcp.server import MCPServer
mcp = MCPServer("echo")
@mcp.tool()
def echo(text: str) -> str:
    return text
mcp.run(transport="streamable-http", host="127.0.0.1", port={PORT})
'''


LAB = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CMD = [sys.executable, "-c", SERVER] if "--py" in sys.argv else [f"{LAB}/node_modules/.bin/tsx", f"{LAB}/server/server-v1.ts", "--port", str(PORT)]


def start():
    p = subprocess.Popen(CMD, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    for _ in range(100):
        try:
            socket.create_connection(("127.0.0.1", PORT), timeout=0.2).close()
            return p
        except OSError:
            time.sleep(0.1)
    raise RuntimeError("server did not start")


def stop(p):
    # SIGKILL the whole group: tsx runs node as a child, and uvicorn waits on the open GET stream on SIGTERM.
    try:
        os.killpg(p.pid, 9)
    except OSError:  # group already gone (macOS answers EPERM for a group of zombies)
        pass
    p.wait()
    for _ in range(100):
        try:
            socket.create_connection(("127.0.0.1", PORT), timeout=0.2).close()
            time.sleep(0.1)
        except OSError:
            return
    raise RuntimeError("old server still listening")


async def main():
    from agent_framework import MCPStreamableHTTPTool

    srv = start()
    tool = MCPStreamableHTTPTool(name="lab", url=f"http://127.0.0.1:{PORT}/mcp")
    await tool.__aenter__()
    try:
        print("before:", [c.text for c in await tool.call_tool("echo", text="before")], flush=True)
        stop(srv); srv = start()
        for i in range(2):
            if "--agent" in sys.argv:
                # The agent loop's per-call step, with include_detailed_errors so the exception text shows.
                from agent_framework import Content
                from agent_framework._tools import _auto_invoke_function, normalize_function_invocation_configuration

                call = Content.from_function_call(call_id=f"c{i}", name="echo", arguments={"text": f"after-{i}"})
                res = await _auto_invoke_function(call, config=normalize_function_invocation_configuration({"include_detailed_errors": True}), tool_map={f.name: f for f in tool.functions})
                print(f"after-{i} (agent step):", res.result, flush=True)
                continue
            try:
                print(f"after-{i}:", [c.text for c in await tool.call_tool("echo", text=f"after-{i}")], flush=True)
            except Exception as e:
                cause = e.__cause__
                print(f"after-{i}: {type(e).__name__}: {e} <- {type(cause).__name__}: {cause}", flush=True)
    finally:
        stop(srv)
        os._exit(0)


asyncio.run(main())
