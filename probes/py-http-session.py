"""Pydantic AI and OpenAI Agents with a Streamable HTTP server that keeps sessions: the server restarts,
the old session id gets 404. Spec: on 404 for a session id the client MUST start a new session.
Usage: .venv-py/bin/python probes/py-http-session.py <pydantic-ai|openai-agents>"""
import asyncio, os, signal, subprocess, sys, time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PORT = 3394
URL = f"http://127.0.0.1:{PORT}/mcp"


def start():
    p = subprocess.Popen([f"{ROOT}/node_modules/.bin/tsx", "server/server-v1.ts", "--port", str(PORT)], cwd=ROOT,
                         stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, start_new_session=True)
    for line in p.stderr:
        if "listening" in line:
            return p


def stop(p):
    os.killpg(p.pid, signal.SIGKILL)
    p.wait()


async def main(kind):
    server = start()
    if kind == "pydantic-ai":
        from pydantic_ai.mcp import MCPToolset
        client = MCPToolset(URL)
        await client.__aenter__()
        call = lambda t: client.direct_call_tool("echo", {"text": t})
    else:
        from agents.mcp import MCPServerStreamableHttp
        client = MCPServerStreamableHttp({"url": URL})
        await client.connect()
        call = lambda t: client.call_tool("echo", {"text": t})

    async def step(label):
        try:
            r = await asyncio.wait_for(call(label), 20)
            print(f"{label}: ok {str(r)[:80]}")
        except BaseException as e:
            print(f"{label}: raised {type(e).__name__}: {str(e)[:150]}")

    await step("before restart")
    stop(server)
    server = start()
    await step("after restart #1")
    await step("after restart #2")
    stop(server)


asyncio.run(main(sys.argv[1]))
