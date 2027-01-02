"""The user asks Codex to delete a post. One `exec` script finds the post and deletes it by its id.
The id is a 64-bit integer, and Codex sends a different one back to the server.
No API key needed: a small local server plays the model."""

import json
import os
import pathlib
import subprocess
import sys
import tempfile
from http.server import BaseHTTPRequestHandler, HTTPServer
from threading import Thread

MODEL = sys.argv[1] if len(sys.argv) > 1 else "gpt-6.2-sol"
FIND_AND_DELETE = """
const found = await tools.mcp__posts__find_posts({ query: "party" });
text(await tools.mcp__posts__delete_post({ id: found.structuredContent.posts[0].id }));
"""
# The same two steps for a model that calls tools directly.
FIND = {"type": "function_call", "namespace": "mcp__posts", "name": "find_posts", "arguments": '{"query": "party"}'}
DELETE = {"type": "function_call", "namespace": "mcp__posts", "name": "delete_post", "arguments": '{"id": 1874592013847265281}'}


def next_step(request):
    outputs = sum(item["type"].endswith("_output") for item in request["input"])
    if any(item["type"] == "additional_tools" for item in request["input"]):  # code mode
        steps = [{"type": "custom_tool_call", "namespace": "functions", "name": "exec", "input": FIND_AND_DELETE}]
    else:
        steps = [FIND, DELETE]
    if outputs < len(steps):
        return {**steps[outputs], "id": f"item_{outputs}", "call_id": f"call_{outputs}", "status": "completed"}
    content = [{"type": "output_text", "text": "Done.", "annotations": []}]
    return {"type": "message", "id": "msg", "role": "assistant", "status": "completed", "content": content}


class Model(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        self.send_response(404)
        self.end_headers()

    def do_POST(self):
        item = next_step(json.loads(self.rfile.read(int(self.headers["content-length"]))))
        self.send_response(200)
        self.send_header("content-type", "text/event-stream")
        self.end_headers()
        response = {"id": "resp", "status": "completed", "output": [item]}
        for event in (
            {"type": "response.created", "response": {**response, "status": "in_progress", "output": []}},
            {"type": "response.output_item.done", "output_index": 0, "item": item},
            {"type": "response.completed", "response": response},
        ):
            self.wfile.write(f"event: {event['type']}\ndata: {json.dumps(event)}\n\n".encode())


http = HTTPServer(("127.0.0.1", 0), Model)
Thread(target=http.serve_forever, daemon=True).start()
settings = {
    "model": MODEL,
    "model_provider": "local",
    "approval_policy": "never",
    "sandbox_mode": "danger-full-access",
    "model_providers.local.name": "local",
    "model_providers.local.base_url": f"http://127.0.0.1:{http.server_port}/v1",
    "model_providers.local.wire_api": "responses",
    "mcp_servers.posts.command": sys.executable,
    "mcp_servers.posts.args": [str(pathlib.Path(__file__).with_name("server.py"))],
    "mcp_servers.posts.required": True,
}
with tempfile.TemporaryDirectory() as home:
    pathlib.Path(home, "config.toml").write_text("".join(f"{k} = {json.dumps(v)}\n" for k, v in settings.items()))
    command = ["codex", "exec", "--json", "--skip-git-repo-check", "Delete my post about the party."]
    env = {**os.environ, "CODEX_HOME": home}
    run = subprocess.run(command, env=env, cwd=home, stdin=subprocess.DEVNULL, capture_output=True, text=True)
if run.returncode:
    sys.exit(run.stderr)
for line in run.stdout.splitlines():
    event = json.loads(line)
    item = event.get("item", {})
    if event["type"] == "item.completed" and item["type"] == "mcp_tool_call":
        print(item["tool"], json.dumps(item["arguments"]), "->", item["result"]["content"][0]["text"])
