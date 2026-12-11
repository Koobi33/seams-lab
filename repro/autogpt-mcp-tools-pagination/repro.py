"""Lists tools through AutoGPT's MCPClient (backend/blocks/mcp/client.py). Needs AUTOGPT_BACKEND=<AutoGPT>/autogpt_platform/backend.

Loads the client without running backend/blocks/__init__.py, which pulls in the whole platform.
"""
import asyncio, os, sys, types

root = os.environ["AUTOGPT_BACKEND"]
sys.path.insert(0, root)
for name in ("backend.blocks", "backend.blocks.mcp"):
    pkg = types.ModuleType(name)
    pkg.__path__ = [os.path.join(root, *name.split("."))]
    sys.modules[name] = pkg
# backend.util.json imports prisma.Json (the ORM client is generated at build time); a stand-in is enough here.
prisma = types.ModuleType("prisma")
prisma.Json = type("Json", (), {"__init__": lambda self, data: setattr(self, "data", data)})
sys.modules["prisma"] = prisma
# helpers.py imports the credentials store; the client only needs normalize_mcp_url from it.
helpers = types.ModuleType("backend.blocks.mcp.helpers")
helpers.normalize_mcp_url = lambda url: url.strip().removesuffix("/")
sys.modules["backend.blocks.mcp.helpers"] = helpers
from backend.blocks.mcp.client import MCPClient

async def main():
    url = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8768/mcp"
    client = MCPClient(url)
    await client.initialize()
    tools = await client.list_tools()
    print(f"list_tools returned {len(tools)} tools: {[t.name for t in tools]}")

asyncio.run(main())
