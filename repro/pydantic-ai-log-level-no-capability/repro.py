"""MCPToolset(log_level=...) against a stdio server that does not declare `logging`."""
import asyncio
import os
import sys
from pathlib import Path

from fastmcp.client.transports import StdioTransport
from pydantic_ai.mcp import MCPToolset

SERVER = str(Path(__file__).with_name("server.py"))
SERVER_PYTHON = os.environ.get("SERVER_PYTHON", sys.executable)  # a venv with mcp<2


async def main() -> None:
    for log_level in (None, 'warning'):
        toolset = MCPToolset(StdioTransport(command=SERVER_PYTHON, args=[SERVER]), log_level=log_level)
        try:
            async with toolset:
                print(f'log_level={log_level}: ok, {len(await toolset.list_tools())} tool(s)')
        except Exception as e:
            print(f'log_level={log_level}: {type(e).__name__}: {e}')


asyncio.run(main())
