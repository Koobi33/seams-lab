"""What PraisonAI hands the agent for a two-block result and an isError result (stdio, and SSE via the same server)."""
import subprocess, sys, time
from praisonaiagents.mcp import MCP
import importlib.metadata as md

server = __file__.replace("repro.py", "server.py")
sse = sys.argv[1:] == ["sse"]
if sse:
    proc = subprocess.Popen([sys.executable, server, "sse"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(3)
    mcp = MCP("http://127.0.0.1:8765/sse")
else:
    mcp = MCP(command=sys.executable, args=[server])
tools = {t.__name__: t for t in mcp.get_tools()}
print("praisonaiagents", md.version("praisonaiagents"), "sse" if sse else "stdio")
print("read_files ->", repr(tools["read_files"]()))
print("fail       ->", repr(tools["fail"]()))
mcp.shutdown()
if sse:
    proc.terminate()
