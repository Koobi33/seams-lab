"""Tasks (SEP-2663) scenarios against server/tasks_server.py over HTTP, FastMCP client (call_tool polls tasks/get).
Usage: python probes/tasks_scenarios.py <restart|cancel>"""
import asyncio, os, subprocess, sys, time
from fastmcp import Client

ROOT = os.path.join(os.path.dirname(__file__), "..")
PORT = 4710
URL = f"http://127.0.0.1:{PORT}/mcp"
LOG = os.path.join(ROOT, "tasks-server.log")

def start():
    log = open(LOG, "a")
    p = subprocess.Popen([sys.executable, os.path.join(ROOT, "server/tasks_server.py"), "--http", str(PORT)], stdout=log, stderr=log)
    for _ in range(60):
        try:
            import urllib.request; urllib.request.urlopen(URL, timeout=0.3)
        except Exception as e:
            if "HTTP Error" in str(e): return p
            time.sleep(0.3)
    return p

async def main(mode):
    open(LOG, "w").close()
    srv = start()
    async with Client(URL) as c:
        t0 = time.time()
        call = asyncio.create_task(c.call_tool("slow_task", {"seconds": 12}))
        await asyncio.sleep(3)
        if mode == "restart":
            srv.kill(); srv.wait(); srv = start()
            print("server restarted at", round(time.time() - t0, 1), "s")
            try:
                r = await asyncio.wait_for(call, 40)
                print("call returned after", round(time.time() - t0, 1), "s:", str(r)[:120])
            except asyncio.TimeoutError:
                print("call still pending after", round(time.time() - t0, 1), "s (polling forever?)")
            except Exception as e:
                print("call failed after", round(time.time() - t0, 1), "s:", type(e).__name__, str(e)[:150])
        else:
            call.cancel()
            try: await call
            except asyncio.CancelledError: print("client cancelled at", round(time.time() - t0, 1), "s")
            await asyncio.sleep(12)
    srv.kill(); srv.wait()
    print("server log:", [l.strip() for l in open(LOG) if "slow_task" in l or "cancel" in l.lower()][-3:])

asyncio.run(main(sys.argv[1]))
