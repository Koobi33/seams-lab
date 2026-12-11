"""Calls a tool through Dify's own MCP client (api/core/mcp) over Streamable HTTP. Needs DIFY_API=<dify>/api."""
import os, sys
sys.path[:0] = [os.path.join(os.path.dirname(__file__), "stubs"), os.environ["DIFY_API"]]
from core.mcp.mcp_client import MCPClient
url = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8766/mcp"
with MCPClient(server_url=url) as client:
    print("tools:", [t.name for t in client.list_tools()])
    print("ping ->", client.invoke_tool("ping", {}).content[0].text)
