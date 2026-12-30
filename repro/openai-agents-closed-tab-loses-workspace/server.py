"""A person closes the browser tab. Real uvicorn and Starlette, and a client that drops the connection at eight
different moments. The agent appends row1 to report.csv, runs a command that takes half a second, appends row2,
and answers. For every moment: what the chat Session has and what the saved workspace has.

python server.py guide    the loop from docs/streaming.md, "Stop when your event consumer exits early"
python server.py plain    a plain "async for"
"""

import asyncio
import sys
import tarfile
import tempfile
from pathlib import Path

import httpx
import uvicorn
from agents import RunConfig, Runner, SQLiteSession
from agents.sandbox import LocalSnapshot, SandboxAgent, SandboxRunConfig
from agents.sandbox.sandboxes.unix_local import UnixLocalSandboxClient
from agents.testing import ScriptedModel, assistant_message, function_call
from starlette.applications import Starlette
from starlette.responses import StreamingResponse
from starlette.routing import Route

FOLDER = Path(tempfile.mkdtemp())
COMMANDS = ["echo row1 >> report.csv", "sleep 0.5; echo ok", "echo row2 >> report.csv"]
# (close the connection after this line of the response, and this many seconds later)
MOMENTS = [(1, 0), (1, 0.2), (2, 0), (3, 0), (4, 0), (4, 0.02), (4, 0.2), (0, 0)]


def start(chat):
    calls = [function_call("exec_command", {"cmd": c}, call_id=f"call_{n}") for n, c in enumerate(COMMANDS)]
    model = ScriptedModel([*[[call] for call in calls], [assistant_message("report.csv has 2 rows.")]])
    sandbox = SandboxRunConfig(
        client=UnixLocalSandboxClient(), snapshot=LocalSnapshot(id=chat, base_path=FOLDER)
    )
    return Runner.run_streamed(
        SandboxAgent(name="Assistant", model=model),
        "Build the report.",
        session=SQLiteSession(chat, FOLDER / "chats.db"),
        run_config=RunConfig(tracing_disabled=True, sandbox=sandbox),
    )


def line(event):
    if event.type == "run_item_stream_event":
        return {"tool_output": "tool\n", "message_output_created": "answer\n"}.get(event.name)


async def plain(chat):
    async for event in start(chat).stream_events():
        if text := line(event):
            yield text


async def guide(chat):
    result = start(chat)
    events = result.stream_events()
    exhausted = False
    try:
        async for event in events:
            if text := line(event):
                yield text
        else:
            exhausted = True
    finally:
        if not exhausted:
            result.cancel()
            await events.aclose()
            async for _event in result.stream_events():
                pass


async def respond(request):
    read = {"plain": plain, "guide": guide}[sys.argv[1]]
    return StreamingResponse(read(request.query_params["chat"]))


async def visit(url, chat, lines, wait):
    async with httpx.AsyncClient(trust_env=False) as http:
        async with http.stream("GET", url, params={"chat": chat}) as response:
            seen = 0
            async for _ in response.aiter_lines():
                seen += 1
                if seen == lines:
                    await asyncio.sleep(wait)
                    break
    await asyncio.sleep(2)

    items = await SQLiteSession(chat, FOLDER / "chats.db").get_items()
    writes = [i for i in items if i.get("type") == "function_call" and "report.csv" in i["arguments"]]
    saved = "nothing"
    if (archive := FOLDER / f"{chat}.tar").exists():
        with tarfile.open(archive) as tar:
            report = next(m for m in tar if m.name.endswith("report.csv"))
            saved = " ".join(tar.extractfile(report).read().decode().split())
    moment = f"{wait * 1000:.0f} ms after line {lines}" if lines else "not closed"
    print(f"{moment:22} Session: {len(writes)} rows written   snapshot: {saved}")


async def main():
    app = Starlette(routes=[Route("/chat", respond)])
    server = uvicorn.Server(uvicorn.Config(app, port=0, log_level="warning"))
    serving = asyncio.create_task(server.serve())
    while not server.started:
        await asyncio.sleep(0.02)
    port = server.servers[0].sockets[0].getsockname()[1]
    for n, (lines, wait) in enumerate(MOMENTS):
        await visit(f"http://127.0.0.1:{port}/chat", f"chat-{n}", lines, wait)
    server.should_exit = True
    await serving


asyncio.run(main())
