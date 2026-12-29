"""A local stand-in for the Anthropic Messages API: answers every request with "answer to: <last user text>"."""
import json
import os
import subprocess
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread


def text(content):
    if isinstance(content, str):
        return content
    return " ".join(b["text"] for b in content if b["type"] == "text" and not b["text"].startswith("<system-reminder>"))


class Model(BaseHTTPRequestHandler):
    calls = 0

    def log_message(self, *args):
        pass

    def reply(self, body, kind="application/json"):
        self.send_response(200)
        self.send_header("content-type", kind)
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_HEAD(self):
        self.reply(b"")

    def do_GET(self):
        self.reply(b'{"data": []}')

    def do_POST(self):
        request = json.loads(self.rfile.read(int(self.headers["content-length"])) or b"{}")
        if not self.path.split("?")[0].endswith("/messages"):
            return self.reply(b'{"input_tokens": 1}')
        Model.calls += 1
        answer = "answer to: " + text([m for m in request["messages"] if m["role"] == "user"][-1]["content"]).strip()
        message = {"id": "msg_1", "type": "message", "role": "assistant", "model": request["model"], "content": [], "stop_reason": None, "stop_sequence": None, "usage": {"input_tokens": 1, "output_tokens": 1}}
        if not request.get("stream"):
            return self.reply(json.dumps({**message, "content": [{"type": "text", "text": answer}], "stop_reason": "end_turn"}).encode())
        events = [
            {"type": "message_start", "message": message},
            {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}},
            {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": answer}},
            {"type": "content_block_stop", "index": 0},
            {"type": "message_delta", "delta": {"stop_reason": "end_turn", "stop_sequence": None}, "usage": {"output_tokens": 1}},
            {"type": "message_stop"},
        ]
        self.reply("".join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n" for e in events).encode(), "text/event-stream")


def start(port=0):
    server = ThreadingHTTPServer(("127.0.0.1", port), Model)
    Thread(target=server.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{server.server_port}"


if __name__ == "__main__":  # python model.py node repro.mjs
    sys.exit(subprocess.run(sys.argv[1:], env={**os.environ, "ANTHROPIC_BASE_URL": start()}).returncode)
