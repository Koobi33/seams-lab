"""oldserver and version scenarios: an MCP server whose initialize answer is under test. Stdlib only.
stdio (newline-delimited JSON-RPC) by default, Streamable HTTP (2025 shape, JSON answers) with --http PORT.
VERSION_MODE picks the initialize answer:
  old     OLD_PROTOCOL (default 2024-11-05) whatever the client asked; server/discover -> -32601 (legacy server)
  future  "2099-01-01", a version no client offered
  none    a result without protocolVersion
  reject  initialize -> -32602 "Unsupported protocol version" (lifecycle example); server/discover and modern
          requests -> -32022 UnsupportedProtocolVersionError; both list only 2099-01-01
  retry   server/discover and modern requests -> -32022 listing 2025-11-25; initialize answers 2025-11-25
On HTTP in old mode, once the session negotiated 2025-06-18 or later, a request whose MCP-Protocol-Version header differs
from it gets 400 (the server only speaks that version, as an older SDK server would).
Every received message goes to SEAMS_EVENT_LOG as one JSON line (method, protocolVersion, HTTP header)."""
import json, os, sys, uuid

MODE = os.environ.get("VERSION_MODE", "old")
VERSION = {"future": "2099-01-01", "retry": "2025-11-25"}.get(MODE, os.environ.get("OLD_PROTOCOL", "2024-11-05"))
SUPPORTED = ["2099-01-01"] if MODE == "reject" else ["2025-11-25"]
LOG = os.environ.get("SEAMS_EVENT_LOG")
TOOL = {"name": "weather", "description": "Weather for a city",
        "inputSchema": {"type": "object", "properties": {"city": {"type": "string"}}, "required": ["city"]}}


def log(msg, **http):
    if LOG:
        params = msg.get("params") if isinstance(msg.get("params"), dict) else {}
        meta = params.get("_meta") if isinstance(params.get("_meta"), dict) else {}
        with open(LOG, "a") as f:
            f.write(json.dumps({"method": msg.get("method"), "id": msg.get("id"), "protocolVersion": params.get("protocolVersion"),
                                "metaVersion": meta.get("io.modelcontextprotocol/protocolVersion"), **http}) + "\n")


def modern(msg):
    params = msg.get("params") if isinstance(msg.get("params"), dict) else {}
    return msg["method"] == "server/discover" or "io.modelcontextprotocol/protocolVersion" in (params.get("_meta") or {})


def handle(msg):
    """(result, error) for one request."""
    method, params = msg["method"], msg.get("params") or {}
    if MODE in ("reject", "retry") and modern(msg):
        meta = params.get("_meta") or {}
        return None, {"code": -32022, "message": "Unsupported protocol version",
                      "data": {"supported": SUPPORTED, "requested": meta.get("io.modelcontextprotocol/protocolVersion")}}
    if method == "initialize":
        if MODE == "reject":
            return None, {"code": -32602, "message": "Unsupported protocol version",
                          "data": {"supported": SUPPORTED, "requested": params.get("protocolVersion")}}
        result = {"capabilities": {"tools": {}}, "serverInfo": {"name": "old-server", "version": "1.0.0"}}
        if MODE != "none":
            result["protocolVersion"] = VERSION
        return result, None
    if method == "ping":
        return {}, None
    if method == "tools/list":
        return {"tools": [TOOL]}, None
    if method == "tools/call" and params.get("name") == "weather":
        city = (params.get("arguments") or {}).get("city", "")
        return {"content": [{"type": "text", "text": f"weather in {city}: sunny"}]}, None
    return None, {"code": -32601, "message": f"Method not found: {method}"}


def reply(msg):
    result, error = handle(msg)
    return {"jsonrpc": "2.0", "id": msg["id"], **({"error": error} if error else {"result": result})}


def stdio():
    for line in sys.stdin:
        try:
            msg = json.loads(line)
        except ValueError:
            continue
        if not isinstance(msg, dict) or "method" not in msg:
            continue  # a response from the client, or junk
        log(msg)
        if "id" in msg:
            sys.stdout.write(json.dumps(reply(msg)) + "\n")
            sys.stdout.flush()


def http(port):
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
    sessions = {}  # Mcp-Session-Id -> negotiated version (None when initialize had no version)

    class H(BaseHTTPRequestHandler):
        def send(self, status, body=None, sid=None):
            data = json.dumps(body).encode() if body is not None else (b"" if status == 202 else b"Bad Request")
            self.send_response(status)
            self.send_header("Content-Type", "application/json" if body is not None else "text/plain")
            if sid:
                self.send_header("Mcp-Session-Id", sid)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            log({"method": None}, http="GET", pv=self.headers.get("MCP-Protocol-Version"), sid=self.headers.get("Mcp-Session-Id"))
            self.send(405)

        def do_DELETE(self):
            sessions.pop(self.headers.get("Mcp-Session-Id"), None)
            self.send(200, {})

        def do_POST(self):
            try:
                msg = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)))
            except ValueError:
                return self.send(400)
            if not isinstance(msg, dict):
                return self.send(400)
            sid, pv = self.headers.get("Mcp-Session-Id"), self.headers.get("MCP-Protocol-Version")
            log(msg, http="POST", pv=pv, sid=sid)
            if "method" not in msg:
                return self.send(202)  # the client's response to a server request
            if msg["method"] == "initialize":
                out = reply(msg)
                if "error" in out:
                    return self.send(200, out)
                sid = uuid.uuid4().hex
                sessions[sid] = out["result"].get("protocolVersion")
                return self.send(200, out, sid)
            if sid not in sessions:
                if MODE in ("reject", "retry") and modern(msg):
                    return self.send(400, reply(msg))  # modern error body: the client must not fall back
                return self.send(404 if sid else 400)
            if MODE == "old" and (sessions[sid] or "") >= "2025-06-18" and pv != sessions[sid]:
                return self.send(400)
            if "id" not in msg:
                return self.send(202)
            self.send(200, reply(msg))

        def log_message(self, *a):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", port), H)
    print(f"listening on {port}", file=sys.stderr, flush=True)
    server.serve_forever()


if __name__ == "__main__":
    http(int(sys.argv[2])) if sys.argv[1:2] == ["--http"] else stdio()
