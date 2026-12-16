"""Stdio MCP server, no dependencies: 5 tools and 5 prompts, 2 per page.

Each request is also logged to stderr (Zed shows it in its log) and, if given, to the file in argv[1].
"""
import json
import sys

LOG = open(sys.argv[1], "a") if len(sys.argv) > 1 else None

TOOLS = [{"name": f"tool_{i}", "description": "test", "inputSchema": {"type": "object"}} for i in range(1, 6)]
PROMPTS = [{"name": f"prompt_{i}", "description": "test"} for i in range(1, 6)]


def page(items, params, key):
    start = int((params or {}).get("cursor") or 0)
    result = {key: items[start:start + 2]}
    if start + 2 < len(items):
        result["nextCursor"] = str(start + 2)
    return result


for line in sys.stdin:
    msg = json.loads(line)
    if "id" not in msg:
        continue
    method, params = msg.get("method"), msg.get("params")
    entry = f"request {method} params={json.dumps(params)}"
    print(entry, file=sys.stderr, flush=True)
    if LOG:
        print(entry, file=LOG, flush=True)
    if method == "initialize":
        result = {
            "protocolVersion": params["protocolVersion"],
            "capabilities": {"tools": {}, "prompts": {}},
            "serverInfo": {"name": "paged", "version": "1.0.0"},
        }
    elif method == "tools/list":
        result = page(TOOLS, params, "tools")
    elif method == "prompts/list":
        result = page(PROMPTS, params, "prompts")
    elif method == "prompts/get":
        result = {"messages": [{"role": "user", "content": {"type": "text", "text": params["name"]}}]}
    elif method == "tools/call":
        result = {"content": [{"type": "text", "text": params["name"]}]}
    else:
        sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": msg["id"], "error": {"code": -32601, "message": method}}) + "\n")
        sys.stdout.flush()
        continue
    sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": msg["id"], "result": result}) + "\n")
    sys.stdout.flush()
