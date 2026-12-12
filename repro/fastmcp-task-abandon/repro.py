"""A tasked tools/call that times out or is cancelled leaves the task running on the server.
Usage: python repro.py <timeout|cancel> <slow_task|slow_plain>"""
import asyncio, os, subprocess, sys, time, urllib.request
import fastmcp_tasks  # noqa: F401  (enables the client side of the tasks extension)
from fastmcp import Client

mode, tool = sys.argv[1], sys.argv[2]
PORT = 4720
here = os.path.dirname(os.path.abspath(__file__))
srv = subprocess.Popen([sys.executable, os.path.join(here, "server.py"), str(PORT)])
for _ in range(100):
    try: urllib.request.urlopen(f"http://127.0.0.1:{PORT}/mcp", timeout=0.3)
    except Exception as e:
        if "HTTP Error" in str(e): break
        time.sleep(0.2)

async def main():
    async with Client(f"http://127.0.0.1:{PORT}/mcp") as client:
        t0 = time.time()
        if mode == "timeout":
            try:
                await client.call_tool(tool, {"seconds": 8}, timeout=2)
            except Exception as e:
                print(f"[client] call_tool raised {type(e).__name__} after {time.time() - t0:.1f}s", flush=True)
        else:
            call = asyncio.create_task(client.call_tool(tool, {"seconds": 8}))
            await asyncio.sleep(2)
            call.cancel()
            try: await call
            except asyncio.CancelledError: print(f"[client] call cancelled after {time.time() - t0:.1f}s", flush=True)
        await asyncio.sleep(8)  # keep the session open and watch the server

asyncio.run(main())
srv.kill()
