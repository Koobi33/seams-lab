"""Strands MCPClient(auto_reconnect=True) never reconnects to a TypeScript SDK server that restarted.

The server forgets the session and answers the old session id with HTTP 404 and the JSON-RPC error
-32001 "Session not found". mcp 2.x passes that error on; Strands only treats -32600 as a lost session.

    npm install
    pip install strands-agents
    python repro.py
"""
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path

from strands.tools.mcp import MCPClient

PORT = 3399
URL = f"http://127.0.0.1:{PORT}/mcp"


def start_server():
    proc = subprocess.Popen(["node", str(Path(__file__).with_name("server.mjs")), str(PORT)])
    for _ in range(50):
        try:
            urllib.request.urlopen(URL, timeout=0.2)
        except urllib.error.HTTPError:
            return proc  # up (it rejects a bare GET)
        except OSError:
            time.sleep(0.2)
    raise RuntimeError("server did not start")


def call(client, n):
    result = client.call_tool_sync(f"call-{n}", "echo", {"text": f"call {n}"})
    return result["status"], result["content"][0].get("text")


server = start_server()
with MCPClient(url=URL, auto_reconnect=True) as client:
    print("before restart:", call(client, 1))
    server.kill()
    server.wait()
    server = start_server()
    print("after restart: ", call(client, 2))
    print("next call:     ", call(client, 3))
server.kill()
