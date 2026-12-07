"""python edge.py <all|end|refuse|mnf|noack|fastmcp418>; fastmcp418 needs FM418_PY=<venv with fastmcp==4.1.8>/bin/python."""
import asyncio, gc, os, sys, time, warnings
from fastmcp.client.transports import StdioTransport
from pydantic_ai.mcp import MCPToolset

HERE = os.path.dirname(os.path.abspath(__file__))
case = sys.argv[1]
names = lambda xs: sorted(getattr(x, 'name', None) or str(x.uri) for x in xs)


def server(mode, py=sys.executable, script=os.path.join(HERE, 'edge_server.py'), args=None):
    return MCPToolset(StdioTransport(command=py, args=args or [script, mode], keep_alive=True))


async def main():
    out = []
    with warnings.catch_warnings(record=True) as w:
        warnings.simplefilter('always')
        if case == 'fastmcp418':
            ts = server(None, py=os.environ['FM418_PY'], args=[os.path.join(HERE, 'py_server.py'), 'fastmcp-ctx'])
        else:
            ts = server(case)
        t0 = time.monotonic()
        async with ts:
            out.append(f'aenter {time.monotonic() - t0:.1f}s, caps tools/res/prompts listChanged='
                       f'{ts.capabilities.tools_list_changed}/{ts.capabilities.resources_list_changed}/{ts.capabilities.prompts_list_changed}')
            if case == 'all':
                await ts.list_tools(); await ts.list_resources(); await ts.list_prompts()
                await ts.direct_call_tool('add_all', {})
                await asyncio.sleep(1)
                out.append(f"cached tools={names(await ts.list_tools())} resources={names(await ts.list_resources())} prompts={names(await ts.list_prompts())}")
            elif case == 'end':
                await ts.list_tools()
                await ts.direct_call_tool('end_listen', {})
                await asyncio.sleep(1)
                await ts.list_tools()  # would refill the cache if caching continued
                await ts.direct_call_tool('add_tool_silently', {})
                out.append(f"after stream end + silent add: toolset.list_tools()={names(await ts.list_tools())}")
            elif case in ('refuse', 'noack', 'mnf'):
                await ts.list_tools()
                await ts.direct_call_tool('add_tool_silently', {})
                out.append(f"after silent add (expected stale, cache kept): {names(await ts.list_tools())}")
            elif case == 'fastmcp418':
                await ts.list_tools()
                await ts.direct_call_tool('add_tool', {})
                await asyncio.sleep(1)
                out.append(f"late_tool in toolset.list_tools()={'late_tool' in names(await ts.list_tools())}")
        await asyncio.sleep(0.2)
        others = [t for t in asyncio.all_tasks() if t is not asyncio.current_task()]
        out.append(f'tasks left after exit: {len(others)} {[t.get_coro().__qualname__ for t in others]}')
        gc.collect()
    for x in w:
        out.append(f'WARNING {x.category.__name__}: {str(x.message)[:200]}')
    print(f'[{case}]\n  ' + '\n  '.join(out))

asyncio.run(main())
