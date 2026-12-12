"""MCP server with a task-augmented tool (FastMCP task=True), for the Tasks scenarios.
stdio by default; `--http PORT` for Streamable HTTP. Logs to stderr."""
import asyncio, sys
from fastmcp import FastMCP
from fastmcp.utilities.tasks import TaskConfig
from fastmcp_tasks import TasksExtension

mcp = FastMCP("lab-tasks")
# In-memory task queue: tasks live as long as this process.
mcp.add_extension(TasksExtension(url="memory://"))

@mcp.tool(task=True)
async def slow_task(seconds: int) -> str:
    """Works for N seconds as an MCP task."""
    for i in range(seconds):
        await asyncio.sleep(1)
    print(f"[tasks-server] slow_task finished {seconds}s", file=sys.stderr, flush=True)
    return f"finished {seconds} seconds"

# taskreq scenario: a tool that can only run as a task. A client without Tasks support should
# see a clear error, not a hang or a silent empty result.
@mcp.tool(task=TaskConfig(mode="required"))
async def task_required(seconds: int = 1) -> str:
    """Only runs as an MCP task."""
    await asyncio.sleep(seconds)
    return f"task finished {seconds}s"

# fail scenario: the task itself fails; the client should surface the error text.
@mcp.tool(task=True)
async def fail_task(seconds: int = 1) -> str:
    """Fails after N seconds as an MCP task."""
    await asyncio.sleep(seconds)
    raise ValueError("disk quota exceeded in fail_task")

if __name__ == "__main__":
    if "--http" in sys.argv:
        mcp.run(transport="http", port=int(sys.argv[sys.argv.index("--http") + 1]))
    else:
        mcp.run()
