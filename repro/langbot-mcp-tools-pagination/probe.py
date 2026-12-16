"""Runtime repro: LangBot's RuntimeMCPSession.refresh() (called on every connect) over a real
MCP ClientSession to a stdio server with 5 tools served 2 per page. Run from a LangBot checkout."""
import asyncio, json, sys
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
import langbot.pkg.provider.modelmgr.modelmgr  # same import order as the test suite (avoids a circular import)
from langbot.pkg.api.http.context import ExecutionContext
from langbot.pkg.provider.tools.loaders.mcp import RuntimeMCPSession

ctx = ExecutionContext(instance_uuid="i", workspace_uuid="w", placement_generation=1, query_uuid="q")
binding = SimpleNamespace(instance_uuid="i", workspace_uuid="w", placement_generation=1)
ap = SimpleNamespace(logger=Mock(), workspace_service=SimpleNamespace(get_execution_binding=AsyncMock(return_value=binding)))

async def main():
    params = StdioServerParameters(command=sys.executable, args=["-I", sys.argv[1]])
    async with stdio_client(params) as (r, w), ClientSession(r, w) as client:
        await client.initialize()
        s = RuntimeMCPSession("paged", {"uuid": "srv", "mode": "stdio"}, True, ap, ctx)
        s.session = client
        await s.refresh()
        print("TOOLS", json.dumps([f.name for f in s.functions]))

asyncio.run(main())
