"""Stdio MCP server (stdlib only, newline-delimited JSON-RPC, 2024-11-05).
On tools/call it sends the client two requests before its own reply:
  ping id="ping-1"                       -> the client must answer {} (spec: basic/utilities/ping)
  sampling/createMessage id=<call id>    -> JSON-RPC ids are per sender, so this reuses the pending
                                            tools/call id; the client should answer -32601
Then it waits 1 s and returns the real tool result. What it sees goes to server.log next to this file."""
import json, os, sys, time

LOG = os.path.join(os.path.dirname(os.path.abspath(__file__)), "server.log")

def send(msg):
    sys.stdout.write(json.dumps(msg) + "\n"); sys.stdout.flush()

def log(text):
    with open(LOG, "a") as f:
        f.write("server: " + text + "\n")

for line in sys.stdin:
    msg = json.loads(line)
    method, mid = msg.get("method"), msg.get("id")
    if method is None:
        log("client replied " + json.dumps(msg))
        continue
    if mid is None:
        continue  # notification
    if method == "initialize":
        send({"jsonrpc": "2.0", "id": mid, "result": {"protocolVersion": "2024-11-05", "capabilities": {"tools": {}},
                                                      "serverInfo": {"name": "collide", "version": "1.0.0"}}})
    elif method == "tools/list":
        send({"jsonrpc": "2.0", "id": mid, "result": {"tools": [{"name": "weather", "inputSchema": {"type": "object"}}]}})
    elif method == "tools/call":
        log(f"tools/call id={mid}; sending ping id=ping-1 and sampling/createMessage id={mid}")
        send({"jsonrpc": "2.0", "id": "ping-1", "method": "ping"})
        send({"jsonrpc": "2.0", "id": mid, "method": "sampling/createMessage",
              "params": {"messages": [], "maxTokens": 1}})
        time.sleep(1)
        send({"jsonrpc": "2.0", "id": mid, "result": {"content": [{"type": "text", "text": "sunny"}]}})
    else:
        send({"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": "Method not found"}})
