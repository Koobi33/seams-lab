"""Agent Framework: a tool result with isError=true reaches the model as "Error: Function failed.".

The server's error text is what MCP says the model should see (2025-11-25 server/tools, Error Handling: "Clients SHOULD
provide tool execution errors to language models to enable self-correction"). Run with the .venv-maf interpreter:
  .venv-maf/bin/python probes/maf-iserror.py
Prints the function_result the agent loop hands the chat client, with the default config and include_detailed_errors.
"""
import asyncio
import os
import sys

SERVER = '''
from mcp.server import MCPServer
from mcp.types import CallToolResult, TextContent
mcp = MCPServer("lab")
@mcp.tool()
def book(date: str) -> CallToolResult:
    return CallToolResult(content=[TextContent(type="text", text="Invalid date: must be in the future.")], is_error=True)
mcp.run()
'''


async def main():
    from agent_framework import Content, MCPStdioTool
    from agent_framework._tools import _auto_invoke_function, normalize_function_invocation_configuration

    async with MCPStdioTool(name="lab", command=sys.executable, args=["-c", SERVER], env=dict(os.environ)) as tool:
        call = Content.from_function_call(call_id="c1", name="book", arguments={"date": "2020-01-01"})
        tools = {f.name: f for f in tool.functions}
        for cfg in (None, {"include_detailed_errors": True}):
            # _auto_invoke_function is the per-call step of the agent's function-invocation loop.
            res = await _auto_invoke_function(call, config=normalize_function_invocation_configuration(cfg), tool_map=tools)
            print(f"config={cfg}: result={res.result!r}", flush=True)


asyncio.run(main())
