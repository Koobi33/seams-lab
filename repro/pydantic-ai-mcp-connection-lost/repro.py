"""python repro.py [http|stdio]: an MCP server goes away during one tool call and comes back. No API key needed."""
import asyncio
import logging
import os
import signal
import socket
import subprocess
import sys
from importlib.metadata import version

URL = "http://127.0.0.1:41975/mcp"

if "server" in sys.argv:
    from mcp.server.mcpserver import MCPServer

    app = MCPServer("status")

    @app.tool()
    async def server_status() -> str:
        return f"pid {os.getpid()}"

    app.run("stdio") if "stdio" in sys.argv else app.run("streamable-http", port=41975)
    sys.exit()

from fastmcp.client.transports import StdioTransport
from pydantic_ai import Agent
from pydantic_ai.mcp import MCPToolset
from pydantic_ai.messages import ModelRequest, ModelResponse, RetryPromptPart, TextPart, ToolCallPart, ToolReturnPart
from pydantic_ai.models.function import FunctionModel

logging.disable(logging.CRITICAL)
HTTP = "stdio" not in sys.argv


async def start_server():
    process = subprocess.Popen([sys.executable, __file__, "server"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    while True:
        try:
            socket.create_connection(("127.0.0.1", 41975), 1).close()
            return process
        except OSError:
            await asyncio.sleep(0.05)


def model(messages, info):
    """Calls the tool once, then repeats what it got."""
    last = messages[-1].parts[-1]
    if isinstance(messages[-1], ModelRequest) and isinstance(last, (ToolReturnPart, RetryPromptPart)):
        return ModelResponse(parts=[TextPart(f"{type(last).__name__}: {last.content}")])
    return ModelResponse(parts=[ToolCallPart("server_status", {})])


async def main():
    print({name: version(name) for name in ("pydantic-ai-slim", "fastmcp-slim", "mcp")})
    target = URL if HTTP else StdioTransport(sys.executable, [__file__, "server", "stdio"])
    agent = Agent(FunctionModel(model), toolsets=[MCPToolset(target)])

    async def run(when):
        try:
            result = (await agent.run("Is the server up?")).output
        except Exception as error:
            result = f"run raised {type(error).__name__}: {error}"
        print(f"{when:16} {result}")
        return result

    process = await start_server() if HTTP else None
    try:
        async with agent:
            first = await run("before")
            if HTTP:
                process.kill()
                process.wait()
                await run("server is down")
                process = await start_server()
            else:
                os.kill(int(first.split()[-1]), signal.SIGKILL)
                await run("server is down")
            await run("back, run 1")
            await run("back, run 2")
    except Exception as error:
        print(f"{'leaving':16} async with agent raised {type(error).__name__}: {error}")
    finally:
        await run("re-entered")
        if process:
            process.kill()


asyncio.run(main())
