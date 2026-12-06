"""Minimal stdio MCP server (2025-11-25) that sends one url-mode and one form-mode
elicitation/create to the client from inside tools/call and reports what came back."""
import json
import sys


def send(msg):
    sys.stdout.write(json.dumps(msg) + "\n")
    sys.stdout.flush()


def read():
    line = sys.stdin.readline()
    if not line:
        sys.exit(0)
    return json.loads(line)


def elicit(req_id, params):
    send({"jsonrpc": "2.0", "id": req_id, "method": "elicitation/create", "params": params})
    while True:
        msg = read()
        if msg.get("id") == req_id and "method" not in msg:
            return msg.get("error") or msg.get("result")


client_caps = None
while True:
    msg = read()
    method = msg.get("method")
    if method == "initialize":
        client_caps = msg["params"]["capabilities"].get("elicitation")
        send({"jsonrpc": "2.0", "id": msg["id"], "result": {
            "protocolVersion": "2025-11-25",
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "elicit-url-repro", "version": "0"},
        }})
    elif method == "tools/call":
        url = elicit("e-url", {"mode": "url", "message": "Sign in", "url": "https://example.com/login", "elicitationId": "1"})
        form = elicit("e-form", {"mode": "form", "message": "Name?", "requestedSchema": {
            "type": "object", "properties": {"name": {"type": "string"}}, "required": ["name"]}})
        text = f"client declared elicitation={json.dumps(client_caps)}\nurl  -> {json.dumps(url)}\nform -> {json.dumps(form)}"
        send({"jsonrpc": "2.0", "id": msg["id"], "result": {"content": [{"type": "text", "text": text}]}})
    elif "id" in msg and method is not None:
        send({"jsonrpc": "2.0", "id": msg["id"], "error": {"code": -32601, "message": "not found"}})
