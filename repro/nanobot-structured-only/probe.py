import asyncio, os, sys
from nanobot.agent.tools.mcp import connect_mcp_servers
from nanobot.agent.tools.registry import ToolRegistry
from nanobot.config.schema import MCPServerConfig

LAB = os.environ.get("SEAMS_LAB", os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))

async def main():
    reg = ToolRegistry()
    cfg = MCPServerConfig(command="npx", args=["tsx", f"{LAB}/repro-structured/server.ts"], cwd=LAB)
    conns = await connect_mcp_servers({"w": cfg}, reg)
    print("tools:", reg.tool_names, flush=True)
    out = await reg.execute("mcp_w_weather", {"city": "Oslo"})
    print("result:", repr(out), flush=True)
    os._exit(0)

asyncio.run(main())
