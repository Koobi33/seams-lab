"""Pydantic AI MCPToolset: do the cached tool and resource lists pick up what the server adds and announces?

python repro.py <server>
  ts-stdio, ts-http   seams-lab server (MCP TypeScript SDK v2, ../../server/server.ts)
  fastmcp-ctx, fastmcp-notify, sdk-notify, sdk-session   py_server.py (see its docstring)

Over Streamable HTTP the TS SDK v2 server builds a fresh McpServer per request, so a tool registered in one call
is gone by the next tools/list; there the check uses resources (bump_counter adds lab://extra-N to shared state).
"""
import asyncio
import importlib.metadata as md
import os
import subprocess
import sys
import time

from fastmcp.client.transports import StdioTransport
from pydantic_ai.mcp import MCPToolset

HERE = os.path.dirname(os.path.abspath(__file__))
TS_SERVER = os.path.join(HERE, '..', '..', 'server', 'server.ts')
which = sys.argv[1]
os.environ['SEAMS_SUBSCRIBE'] = '1'  # seams-lab server: lab://counter resources, bump_counter


async def check_tools(toolset: MCPToolset) -> str:
    names = lambda tools: [t.name for t in tools]
    await toolset.list_tools()  # fills the cache
    await toolset.direct_call_tool('add_tool', {})
    await asyncio.sleep(1)
    cached = 'late_tool' in names(await toolset.list_tools())
    live = 'late_tool' in names(await toolset.client.list_tools())
    return f'tools: toolset.list_tools() has late_tool={cached}, client.list_tools() has it={live}'


async def check_resources(toolset: MCPToolset) -> str:
    uris = lambda resources: {str(r.uri) for r in resources}
    before = uris(await toolset.list_resources())  # fills the cache
    await toolset.direct_call_tool('bump_counter', {'times': 0, 'listChanged': True})
    await asyncio.sleep(1)
    cached = len(uris(await toolset.list_resources()) - before)
    live = len(uris(await toolset.client.list_resources()) - before)
    return f'resources: new in toolset.list_resources()={cached}, in client.list_resources()={live}'


async def main() -> None:
    proc = None
    checks = [check_tools]
    if which == 'ts-stdio':
        toolset = MCPToolset(StdioTransport(command='npx', args=['tsx', TS_SERVER], env=dict(os.environ), keep_alive=True))
        checks.append(check_resources)
    elif which == 'ts-http':
        proc = subprocess.Popen(['npx', 'tsx', TS_SERVER, '--http', '--port', '3391'], stderr=subprocess.DEVNULL)
        time.sleep(3)
        toolset = MCPToolset('http://127.0.0.1:3391/mcp')
        checks = [check_resources]
    else:
        toolset = MCPToolset(
            StdioTransport(command=os.environ.get('SERVER_PYTHON', sys.executable), args=[os.path.join(HERE, 'py_server.py'), which], keep_alive=True)
        )
    try:
        async with toolset:
            results = [await check(toolset) for check in checks]
            version = toolset.client.session.protocol_version
        print(f'{which:15} {version}  ' + '; '.join(results))
    finally:
        if proc:
            proc.terminate()


print(f"pydantic-ai-slim {md.version('pydantic-ai-slim')}, fastmcp-slim {md.version('fastmcp-slim')}, mcp {md.version('mcp')}")
asyncio.run(main())
