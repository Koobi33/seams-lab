"""stdio MCP server that pages tools/list, prompts/list and resources/list: 5 of each, 2 per page.
Every list request is appended to the log file given as the first argument."""
import sys

import anyio
import mcp.types as t
from mcp.server.lowlevel import Server
from mcp.server.stdio import stdio_server

LOG = sys.argv[1] if len(sys.argv) > 1 else None
server = Server("paging")
TOOLS = [t.Tool(name=f"tool_{i}", description=f"tool {i}", inputSchema={"type": "object"}) for i in range(1, 6)]
PROMPTS = [t.Prompt(name=f"prompt_{i}", description=f"prompt {i}") for i in range(1, 6)]
RESOURCES = [t.Resource(uri=f"mem://r{i}", name=f"resource_{i}") for i in range(1, 6)]


def page(kind, items, req):
    cur = req.params.cursor if req.params else None
    start = int(cur or 0)
    nxt = str(start + 2) if start + 2 < len(items) else None
    if LOG:
        with open(LOG, "a") as f:
            f.write(f"{kind}/list cursor={cur!r} -> {[i.name for i in items[start:start + 2]]} next={nxt!r}\n")
    return items[start:start + 2], nxt


@server.list_tools()
async def list_tools(req: t.ListToolsRequest) -> t.ListToolsResult:
    items, nxt = page("tools", TOOLS, req)
    return t.ListToolsResult(tools=items, nextCursor=nxt)


@server.list_prompts()
async def list_prompts(req: t.ListPromptsRequest) -> t.ListPromptsResult:
    items, nxt = page("prompts", PROMPTS, req)
    return t.ListPromptsResult(prompts=items, nextCursor=nxt)


@server.list_resources()
async def list_resources(req: t.ListResourcesRequest) -> t.ListResourcesResult:
    items, nxt = page("resources", RESOURCES, req)
    return t.ListResourcesResult(resources=items, nextCursor=nxt)


@server.call_tool()
async def call_tool(name, arguments):
    return [t.TextContent(type="text", text=name)]


@server.get_prompt()
async def get_prompt(name, arguments):
    return t.GetPromptResult(messages=[t.PromptMessage(role="user", content=t.TextContent(type="text", text=name))])


async def main():
    async with stdio_server() as (r, w):
        await server.run(r, w, server.create_initialization_options())

anyio.run(main)
