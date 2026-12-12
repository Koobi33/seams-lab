import asyncio, sys
from fastmcp import FastMCP
from fastmcp_tasks import TasksExtension

mcp = FastMCP("repro")
mcp.add_extension(TasksExtension(url="memory://"))

async def work(label: str, seconds: int) -> str:
    for i in range(seconds):
        await asyncio.sleep(1)
        print(f"[server] {label} still running at {i + 1}s", file=sys.stderr, flush=True)
    print(f"[server] {label} FINISHED", file=sys.stderr, flush=True)
    return "done"

@mcp.tool(task=True)
async def slow_task(seconds: int) -> str:
    return await work("task tool", seconds)

@mcp.tool
async def slow_plain(seconds: int) -> str:
    return await work("plain tool", seconds)

if __name__ == "__main__":
    mcp.run(transport="http", port=int(sys.argv[1]), show_banner=False, log_level="WARNING")
