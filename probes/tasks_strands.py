"""Strands MCPClient with tasks_config against server/tasks_server.py over HTTP: server restart and cancel mid-task.
Usage: python probes/tasks_strands.py <restart|cancel>"""
import asyncio, os, subprocess, sys, time, threading, urllib.request
from datetime import timedelta
from strands.tools.mcp import MCPClient

ROOT = os.path.join(os.path.dirname(__file__), "..")
SERVER_PY = os.path.join(ROOT, ".venv-tasks/bin/python")
PORT = 4712; URL = f"http://127.0.0.1:{PORT}/mcp"; LOG = os.path.join(ROOT, "tasks-server.log")

def start():
    log = open(LOG, "a")
    p = subprocess.Popen([SERVER_PY, os.path.join(ROOT, "server/tasks_server.py"), "--http", str(PORT)], stdout=log, stderr=log)
    for _ in range(60):
        try: urllib.request.urlopen(URL, timeout=0.3)
        except Exception as e:
            if "HTTP Error" in str(e): return p
            time.sleep(0.3)
    return p

async def main(mode):
    open(LOG, "w").close()
    srv = start()
    c = MCPClient(url=URL, tasks_config={"poll_timeout": timedelta(seconds=40)})
    await asyncio.to_thread(c.start)
    t0 = time.time()
    cancel_signal = threading.Event()
    call = asyncio.create_task(c.call_tool_async("t1", "slow_task", {"seconds": 12}, cancel_signal=cancel_signal))
    await asyncio.sleep(3)
    if mode == "restart":
        srv.kill(); srv.wait(); srv = start()
        print("server restarted at", round(time.time() - t0, 1))
    else:
        cancel_signal.set(); print("cancel signalled at", round(time.time() - t0, 1))
    try:
        r = await asyncio.wait_for(call, 50)
        print("call returned after", round(time.time() - t0, 1), "s:", r.get("status"), str(r.get("content"))[:120])
    except asyncio.TimeoutError:
        print("call still pending after", round(time.time() - t0, 1), "s")
    except Exception as e:
        print("call raised after", round(time.time() - t0, 1), "s:", type(e).__name__, str(e)[:120])
    await asyncio.sleep(10 if mode == "cancel" else 0)
    await asyncio.to_thread(c.stop, None, None, None)
    srv.kill(); srv.wait()
    print("server log:", [l.strip()[:80] for l in open(LOG) if "slow_task" in l][-2:])

asyncio.run(main(sys.argv[1]))
