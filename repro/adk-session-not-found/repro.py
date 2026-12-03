"""An ADK agent keeps failing every MCP tool call after a Streamable HTTP server restarts.

The server (python-sdk) forgets the session and answers the old session id with HTTP 404 and a JSON-RPC
error body. The agent's model is scripted, so no API key is needed.

    pip install google-adk
    python repro.py
"""
import asyncio
import subprocess
import sys
import time
import urllib.error
import urllib.request

PORT = 3398

if sys.argv[1:] == ["server"]:
    from mcp.server.mcpserver import MCPServer

    server = MCPServer("lab")

    @server.tool()
    def echo(text: str) -> str:
        return text

    server.run(transport="streamable-http", port=PORT)
    sys.exit()

from google.adk.agents import LlmAgent
from google.adk.models.base_llm import BaseLlm
from google.adk.models.llm_response import LlmResponse
from google.adk.runners import InMemoryRunner
from google.adk.tools.mcp_tool import McpToolset, StreamableHTTPConnectionParams
from google.genai import types


def start_server():
    proc = subprocess.Popen([sys.executable, __file__, "server"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(50):
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{PORT}/mcp", timeout=0.2)
        except urllib.error.HTTPError:
            return proc  # the server is up (it rejects a bare GET)
        except OSError:
            time.sleep(0.2)
    raise RuntimeError("server did not start")


class EchoOnce(BaseLlm):
    """Calls the echo tool once per user turn, then answers with the tool's result."""

    model: str = "scripted"

    async def generate_content_async(self, llm_request, stream=False):
        last = llm_request.contents[-1].parts[0]
        if last.function_response:
            yield LlmResponse(content=types.Content(role="model", parts=[types.Part(text=str(last.function_response.response))]))
        else:
            call = types.FunctionCall(id="c1", name="echo", args={"text": "hello"})
            yield LlmResponse(content=types.Content(role="model", parts=[types.Part(function_call=call)]))


async def ask(runner, session_id):
    msg = types.Content(role="user", parts=[types.Part(text="echo hello")])
    text = ""
    async for event in runner.run_async(user_id="u", session_id=session_id, new_message=msg):
        if event.content and event.content.parts and event.content.parts[0].text:
            text = event.content.parts[0].text
    return text


async def main():
    server = start_server()
    toolset = McpToolset(connection_params=StreamableHTTPConnectionParams(url=f"http://127.0.0.1:{PORT}/mcp"))
    runner = InMemoryRunner(agent=LlmAgent(name="lab", model=EchoOnce(), tools=[toolset]), app_name="repro")
    session = await runner.session_service.create_session(app_name="repro", user_id="u")

    print("before restart:", await ask(runner, session.id))
    server.kill()
    server.wait()
    server = start_server()  # same URL, the old session is gone
    print("after restart #1:", await ask(runner, session.id))
    print("after restart #2:", await ask(runner, session.id))

    server.kill()
    await toolset.close()


asyncio.run(main())
