"""tools/list_changed for Python clients: does the client's tool listing pick up a tool added at runtime?
Usage: python probes/list_changed.py <pydantic-ai|adk|strands>"""
import asyncio, os, sys
SERVER = ["npx", "tsx", os.path.join(os.path.dirname(__file__), "..", "server", "server.ts")]
which = sys.argv[1]

async def main():
    if which == "pydantic-ai":
        from fastmcp.client.transports import StdioTransport
        from pydantic_ai.mcp import MCPToolset
        s = MCPToolset(StdioTransport(command=SERVER[0], args=SERVER[1:], keep_alive=True))
        await s.__aenter__()
        async def lst(): return [t.name for t in await s.list_tools()]
        async def call(n): return await s.direct_call_tool(n, {})
        close = lambda: s.__aexit__(None, None, None)
    elif which == "adk":
        from google.adk.tools.mcp_tool import McpToolset, StdioConnectionParams
        from mcp import StdioServerParameters
        ts = McpToolset(connection_params=StdioConnectionParams(server_params=StdioServerParameters(command=SERVER[0], args=SERVER[1:]), timeout=30))
        async def lst(): return [t.name for t in await ts.get_tools()]
        async def call(n):
            t = next(t for t in await ts.get_tools() if t.name == n)
            return await t.run_async(args={}, tool_context=None)
        close = ts.close
    else:
        from mcp import StdioServerParameters, stdio_client
        from strands.tools.mcp import MCPClient
        params = StdioServerParameters(command=SERVER[0], args=SERVER[1:])
        c = MCPClient(lambda: stdio_client(params), on_tools_changed=lambda *a: None)
        await asyncio.to_thread(c.start)
        async def lst(): return [t.tool_name for t in await asyncio.to_thread(c.list_tools_sync)]
        async def call(n): return await c.call_tool_async("x", n, {})
        async def close(): await asyncio.to_thread(c.stop, None, None, None)
    before = await lst()
    await call("add_tool")
    await asyncio.sleep(1.5); a1 = await lst()
    await asyncio.sleep(6); a2 = await lst()
    has = lambda xs: any(x.endswith("late_tool") for x in xs)
    print({"client": which, "before": has(before), "after1_5s": has(a1), "after7_5s": has(a2)})
    await close()

asyncio.run(main())
