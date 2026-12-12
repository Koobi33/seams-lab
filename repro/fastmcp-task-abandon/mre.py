import asyncio

import fastmcp_tasks  # noqa: F401  enables client task support
from fastmcp import Client, FastMCP
from fastmcp_tasks import TasksExtension

mcp = FastMCP("repro")
mcp.add_extension(TasksExtension())


@mcp.tool(task=True)
async def long_job() -> str:
    for i in range(1, 5):
        await asyncio.sleep(1)
        print(f"server: long_job still running at {i}s")
    print("server: long_job finished")
    return "done"


async def main():
    async with Client(mcp) as client:
        try:
            await client.call_tool("long_job", {}, timeout=1.5)
        except Exception as e:
            print(f"client: call_tool raised {type(e).__name__}")
        await asyncio.sleep(4)


if __name__ == "__main__":
    asyncio.run(main())
