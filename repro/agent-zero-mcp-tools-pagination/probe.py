"""Runtime repro: Agent Zero's MCPConfig.update (the path settings/initialize use) against a stdio
server with 5 tools served 2 per page. Run from an Agent Zero checkout."""
import json, sys, time
sys.path.insert(0, ".")
from helpers.mcp_handler import MCPConfig

server = sys.argv[1]
MCPConfig.update(json.dumps({"mcpServers": {"paged": {"command": sys.executable, "args": ["-I", server]}}}))
for _ in range(60):
    if MCPConfig.get_instance().is_initialized():
        break
    time.sleep(0.5)
tools = MCPConfig.get_instance().get_tools()
print("TOOLS", json.dumps([name for t in tools for name in t]))
