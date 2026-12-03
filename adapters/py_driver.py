"""Drive a Python MCP client for bin/seams-lab.ts over JSON lines on stdin/stdout.

Usage: python adapters/py_driver.py <pydantic-ai|openai-agents> '<server command as JSON list>'
In:  {"op": "call", "id": 1, "name": "weather", "args": {...}} | {"op": "cancel", "id": 1} | {"op": "close"}
Out: {"ready": true, "version": "..."} first, then {"id": 1, "ok": <value>} or {"id": 1, "error": "...", "kind": "..."}
Values are what the agent framework hands to the model, not the raw MCP result.
"""
import asyncio
import importlib.metadata as md
import json
import os
import sys

client_name, server_cmd = sys.argv[1], json.loads(sys.argv[2])
env = dict(os.environ)


def out(obj):
    sys.stdout.write(json.dumps(obj, default=str) + "\n")
    sys.stdout.flush()


async def open_pydantic_ai():
    from fastmcp.client.transports import StdioTransport
    from pydantic_ai.mcp import MCPToolset

    if isinstance(server_cmd, dict):
        toolset = MCPToolset(server_cmd["url"])
    else:
        toolset = MCPToolset(StdioTransport(command=server_cmd[0], args=server_cmd[1:], env=env, keep_alive=True))
    await toolset.__aenter__()

    async def call(name, args):
        return await toolset.direct_call_tool(name, args)

    return md.version("pydantic-ai-slim"), call, lambda: toolset.__aexit__(None, None, None)


async def open_openai_agents():
    from agents.mcp import MCPServerStdio, MCPServerStreamableHttp, MCPUtil
    from agents.run_context import RunContextWrapper
    from agents.tool_context import ToolContext

    if isinstance(server_cmd, dict):
        server = MCPServerStreamableHttp({"url": server_cmd["url"]}, name="lab")
    else:
        server = MCPServerStdio({"command": server_cmd[0], "args": server_cmd[1:], "env": env}, name="lab")
    await server.connect()
    tools = {t.name: t for t in await MCPUtil.get_function_tools(server, convert_schemas_to_strict=False, run_context=RunContextWrapper(None), agent=None)}

    async def call(name, args):
        raw = json.dumps(args)
        ctx = ToolContext(context=None, tool_name=name, tool_call_id=f"c-{name}", tool_arguments=raw)
        result = await tools[name].on_invoke_tool(ctx, raw)
        # The default failure_error_function turns a failed call into this text for the model.
        if isinstance(result, str) and result.startswith("An error occurred while running the tool"):
            return {"status": "error", "text": result}
        return result

    return md.version("openai-agents"), call, server.cleanup


async def main():
    version, call, close = await {"pydantic-ai": open_pydantic_ai, "openai-agents": open_openai_agents}[client_name]()
    out({"ready": True, "version": version})
    tasks = {}

    async def run(req_id, name, args):
        try:
            out({"id": req_id, "ok": await call(name, args)})
        except asyncio.CancelledError:
            out({"id": req_id, "error": "cancelled", "kind": "CancelledError"})
        except BaseException as e:  # report everything the framework raises, including ExceptionGroup
            out({"id": req_id, "error": str(e) or type(e).__name__, "kind": type(e).__name__})

    loop = asyncio.get_running_loop()
    reader = asyncio.StreamReader()
    await loop.connect_read_pipe(lambda: asyncio.StreamReaderProtocol(reader), sys.stdin)
    while line := await reader.readline():
        msg = json.loads(line)
        if msg["op"] == "call":
            tasks[msg["id"]] = asyncio.create_task(run(msg["id"], msg["name"], msg["args"]))
        elif msg["op"] == "cancel" and msg["id"] in tasks:
            tasks[msg["id"]].cancel()
        elif msg["op"] == "close":
            break
    for t in tasks.values():
        t.cancel()
    try:
        await asyncio.wait_for(close(), 5)
    except BaseException:
        pass


asyncio.run(main())
