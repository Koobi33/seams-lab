"""One agent, one McpToolset with header_provider: every user gets an MCP session of their own.
How long does each user wait for an answer?"""

import asyncio
import logging
import subprocess
import sys
import time
import warnings
from importlib.metadata import version

PORT = 41974
warnings.filterwarnings("ignore")
logging.disable(logging.CRITICAL)

if "server" in sys.argv:
    import uvicorn
    from mcp.server.mcpserver import MCPServer

    mcp = MCPServer("calendar")

    @mcp.tool()
    async def today() -> str:
        return "nothing planned"

    app = mcp.streamable_http_app()

    async def slow(scope, receive, send):
        if scope["type"] == "http":
            # A request takes 0.3 s. The user "stuck" gets no answer at all.
            await asyncio.sleep(60 if (b"x-user", b"stuck") in scope["headers"] else 0.3)
        await app(scope, receive, send)

    uvicorn.run(slow, host="127.0.0.1", port=PORT, log_level="critical")
    sys.exit()

from google.adk.agents import LlmAgent
from google.adk.models import BaseLlm, LlmResponse
from google.adk.runners import InMemoryRunner
from google.adk.tools.mcp_tool import McpToolset, StreamableHTTPConnectionParams
from google.genai import types


class Scripted(BaseLlm):
    async def generate_content_async(self, llm_request, stream=False):
        yield LlmResponse(content=types.ModelContent("hello"))


def new_runner():
    calendar = McpToolset(
        connection_params=StreamableHTTPConnectionParams(url=f"http://127.0.0.1:{PORT}/mcp"),
        header_provider=lambda context: {"x-user": context.user_id},
    )
    return InMemoryRunner(agent=LlmAgent(name="desk", model=Scripted(model="scripted"), tools=[calendar]))


async def ask(runner, user):
    session = await runner.session_service.create_session(app_name=runner.app_name, user_id=user)
    start = time.monotonic()
    async for _ in runner.run_async(user_id=user, session_id=session.id, new_message=types.UserContent("hi")):
        pass
    return time.monotonic() - start


async def main():
    print("google-adk", version("google-adk"), "mcp", version("mcp"))
    for count in (1, 5, 10, 30):
        runner = new_runner()
        waits = await asyncio.gather(*(ask(runner, f"user-{n}") for n in range(count)))
        print(f"{count:2} users at once: answered after {min(waits):.1f} to {max(waits):.1f} s")
        await runner.close()

    runner = new_runner()
    await ask(runner, "ann")
    print(f"ann, her session is open: {await ask(runner, 'ann'):.1f} s")
    stuck = asyncio.create_task(ask(runner, "stuck"))
    await asyncio.sleep(0.1)
    print(f"ann, while the server does not answer another user: {await ask(runner, 'ann'):.1f} s")
    stuck.cancel()


server = subprocess.Popen([sys.executable, __file__, "server"])
time.sleep(2)
try:
    asyncio.run(main())
finally:
    server.kill()
