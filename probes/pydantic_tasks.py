"""pydantic-ai MCPToolset (SDK v2 + fastmcp-tasks) against server/tasks_server.py over HTTP.
Usage: [CLIENT=fastmcp] .venv-pyt/bin/python probes/pydantic_tasks.py <ok|abort|restart|required|fail>
Calls the tool through the toolset directly (no model)."""
import asyncio, os, subprocess, sys, time, urllib.request
from pydantic_ai.mcp import MCPToolset

ROOT = os.path.join(os.path.dirname(__file__), "..")
PY = os.environ.get("SEAMS_PY", os.path.join(ROOT, ".venv-tasks/bin/python"))
PORT, LOG = 4712, os.path.join(ROOT, "tasks-server.log")
URL = f"http://127.0.0.1:{PORT}/mcp"

def start():
    log = open(LOG, "a")
    p = subprocess.Popen([PY, os.path.join(ROOT, "server/tasks_server.py"), "--http", str(PORT)], stdout=log, stderr=log)
    for _ in range(60):
        try: urllib.request.urlopen(URL, timeout=0.3)
        except Exception as e:
            if "HTTP Error" in str(e): return p
            time.sleep(0.3)
    return p

async def main(mode):
    open(LOG, "w").close()
    srv = start()
    ts = MCPToolset(URL)
    from pydantic_ai import RunContext
    from pydantic_ai.models.test import TestModel
    from pydantic_ai.usage import RunUsage
    ctx = RunContext(deps=None, model=TestModel(), usage=RunUsage())
    async with ts:
        tools = await ts.get_tools(ctx)
        name = {"required": "task_required", "fail": "fail_task"}.get(mode, "slow_task")
        print("tool metadata:", tools[name].tool_def.metadata, "legacy:", ts.client.initialize_result is not None, "proto:", getattr(ts.client, "protocol_version", None))
        t0 = time.time()
        args = {"seconds": 2 if mode in ("required", "fail") else 10}
        if os.environ.get("CLIENT") == "fastmcp":  # same session, FastMCP's own call_tool (control)
            call = asyncio.create_task(ts.client.call_tool(name, args))
        else:
            call = asyncio.create_task(ts.call_tool(name, args, ctx, tools[name]))
        await asyncio.sleep(3)
        if mode == "abort":
            call.cancel(); print("cancelled at", round(time.time() - t0, 1), "s")
        if mode == "restart":
            srv.kill(); srv.wait(); srv = start(); print("server restarted at", round(time.time() - t0, 1), "s")
        try:
            r = await asyncio.wait_for(call, 60)
            print("returned after", round(time.time() - t0, 1), "s:", str(r)[:200])
        except asyncio.CancelledError: print("call cancelled")
        except asyncio.TimeoutError: print("still pending after", round(time.time() - t0, 1), "s")
        except Exception as e: print("failed after", round(time.time() - t0, 1), "s:", type(e).__name__, str(e)[:200])
        if mode == "abort": await asyncio.sleep(9)
    srv.kill(); srv.wait()
    print("server log:", [l.strip() for l in open(LOG) if "finished" in l or "quota" in l][-3:])

asyncio.run(main(sys.argv[1]))
