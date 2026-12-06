"""Stdlib stdio MCP server: `slow` sleeps 3 s and answers even if cancelled, `echo` answers at once."""
import json
import sys
import time


def send(msg):
    sys.stdout.write(json.dumps(msg) + "\n")
    sys.stdout.flush()


TOOLS = [
    {"name": "slow", "description": "sleeps 3 s", "inputSchema": {"type": "object", "properties": {}}},
    {"name": "echo", "description": "returns its text", "inputSchema": {"type": "object", "properties": {"text": {"type": "string"}}}},
]

for line in sys.stdin:
    if not line.strip():
        continue
    msg = json.loads(line)
    method, mid = msg.get("method"), msg.get("id")
    print(f"[upstream] {method} id={mid} params={json.dumps(msg.get('params'))[:120]}", file=sys.stderr, flush=True)
    if method == "initialize":
        result = {"protocolVersion": msg["params"]["protocolVersion"], "capabilities": {"tools": {}}, "serverInfo": {"name": "slow", "version": "0"}}
    elif method == "tools/list":
        result = {"tools": TOOLS}
    elif method == "tools/call":
        if msg["params"]["name"] == "slow":
            time.sleep(3)
            text = "slow done"
        else:
            text = msg["params"].get("arguments", {}).get("text", "")
        result = {"content": [{"type": "text", "text": text}], "isError": False}
    elif mid is not None:
        result = {}
    else:
        continue
    send({"jsonrpc": "2.0", "id": mid, "result": result})
