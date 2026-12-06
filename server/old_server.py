"""oldserver scenario: a stdio MCP server that only speaks one old protocol version (OLD_PROTOCOL,
default 2024-11-05). Stdlib only, newline-delimited JSON-RPC. It answers initialize with that version
whatever the client asked, and -32601 for any method it does not know (server/discover included).
Every received method and params.protocolVersion goes to SEAMS_EVENT_LOG as one JSON line."""
import json, os, sys

VERSION = os.environ.get("OLD_PROTOCOL", "2024-11-05")
LOG = os.environ.get("SEAMS_EVENT_LOG")
TOOL = {"name": "weather", "description": "Weather for a city",
        "inputSchema": {"type": "object", "properties": {"city": {"type": "string"}}, "required": ["city"]}}


def log(msg):
    if LOG:
        params = msg.get("params") if isinstance(msg.get("params"), dict) else {}
        with open(LOG, "a") as f:
            f.write(json.dumps({"method": msg.get("method"), "id": msg.get("id"), "protocolVersion": params.get("protocolVersion")}) + "\n")


def handle(method, params):
    if method == "initialize":
        return {"protocolVersion": VERSION, "capabilities": {"tools": {}}, "serverInfo": {"name": "old-server", "version": "1.0.0"}}
    if method == "ping":
        return {}
    if method == "tools/list":
        return {"tools": [TOOL]}
    if method == "tools/call" and params.get("name") == "weather":
        city = (params.get("arguments") or {}).get("city", "")
        return {"content": [{"type": "text", "text": f"weather in {city}: sunny"}]}
    return None


for line in sys.stdin:
    try:
        msg = json.loads(line)
    except ValueError:
        continue
    if not isinstance(msg, dict) or "method" not in msg:
        continue  # a response from the client, or junk
    log(msg)
    if "id" not in msg:
        continue  # notification
    result = handle(msg["method"], msg.get("params") or {})
    reply = {"jsonrpc": "2.0", "id": msg["id"]}
    if result is None:
        reply["error"] = {"code": -32601, "message": f"Method not found: {msg['method']}"}
    else:
        reply["result"] = result
    sys.stdout.write(json.dumps(reply) + "\n")
    sys.stdout.flush()
