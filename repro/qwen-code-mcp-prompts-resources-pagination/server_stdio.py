"""stdio MCP server (2025 protocol) that pages prompts/list and resources/list, 2 items per page, 5 in total."""
from mcp.server.lowlevel import Server
from mcp.server.stdio import stdio_server
import anyio
import os

import sys
LOG = os.environ.get("PAGING_LOG") or (sys.argv[1] if len(sys.argv) > 1 else None)


def log(line):
    if LOG:
        with open(LOG, "a") as f:
            f.write(line + "\n")
import mcp.types as t

server = Server("paging")
PROMPTS = [t.Prompt(name=f"prompt_{i}", description=f"prompt {i}") for i in range(1, 6)]
RESOURCES = [t.Resource(uri=f"mem://r{i}", name=f"resource_{i}") for i in range(1, 6)]


def page(items, cursor):
    start = int(cursor or 0)
    nxt = start + 2
    return items[start:nxt], (str(nxt) if nxt < len(items) else None)


@server.list_prompts()
async def list_prompts(req: t.ListPromptsRequest) -> t.ListPromptsResult:
    cur = req.params.cursor if req.params else None
    items, nxt = page(PROMPTS, cur)
    log(f"prompts/list cursor={cur!r} -> {[p.name for p in items]} next={nxt!r}")
    return t.ListPromptsResult(prompts=items, nextCursor=nxt)


@server.list_resources()
async def list_resources(req: t.ListResourcesRequest) -> t.ListResourcesResult:
    cur = req.params.cursor if req.params else None
    items, nxt = page(RESOURCES, cur)
    log(f"resources/list cursor={cur!r} -> {[r.name for r in items]} next={nxt!r}")
    return t.ListResourcesResult(resources=items, nextCursor=nxt)


@server.get_prompt()
async def get_prompt(name, arguments):
    return t.GetPromptResult(messages=[t.PromptMessage(role="user", content=t.TextContent(type="text", text=name))])


async def main():
    async with stdio_server() as (r, w):
        await server.run(r, w, server.create_initialization_options())

anyio.run(main)
