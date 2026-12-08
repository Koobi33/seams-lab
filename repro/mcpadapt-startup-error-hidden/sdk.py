import sys, time, anyio
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
cases = {"nonexistent": StdioServerParameters(command="/nonexistent-mcp-server"),
         "exits": StdioServerParameters(command=sys.executable, args=["-c", "import sys; sys.exit(3)"])}
async def go(p):
    async with stdio_client(p) as (r, w), ClientSession(r, w) as s:
        await s.initialize()
for n, p in cases.items():
    t = time.time()
    try: anyio.run(go, p)
    except BaseException as e:
        while isinstance(e, BaseExceptionGroup): e = e.exceptions[0]
        print(n, f"{time.time()-t:.1f}s", type(e).__name__, str(e)[:80])
