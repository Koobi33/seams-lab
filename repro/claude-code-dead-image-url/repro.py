import asyncio
import json
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from claude_agent_sdk import ClaudeAgentOptions, ResultMessage, query

URL = "https://photos.example/cake?expires=20261202"
api = {"link_works": True, "refusal": "", "requests": []}


class MessagesApi(BaseHTTPRequestHandler):
    """Local stand-in for POST /v1/messages. It refuses a request that has a dead link in it."""

    def log_message(self, *args):
        pass

    def reply(self, status, content_type, data):
        self.send_response(status)
        self.send_header("content-type", content_type)
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        if "messages" not in body or "max_tokens" not in body:
            return self.reply(200, "application/json", b'{"input_tokens": 1}')
        has_link = URL in json.dumps(body["messages"])
        api["requests"].append("with the link" if has_link else "without the link")
        if has_link and not api["link_works"]:
            error = {"type": "invalid_request_error", "message": api["refusal"]}
            data = json.dumps({"type": "error", "error": error}).encode()
            return self.reply(400, "application/json", data)
        message = {
            "id": "msg_1",
            "type": "message",
            "role": "assistant",
            "model": body["model"],
            "content": [],
        }
        message |= {
            "stop_reason": None,
            "stop_sequence": None,
            "usage": {"input_tokens": 1, "output_tokens": 1},
        }
        delta = {"stop_reason": "end_turn", "stop_sequence": None}
        events = [
            {"type": "message_start", "message": message},
            {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}},
            {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "Yes."}},
            {"type": "content_block_stop", "index": 0},
            {"type": "message_delta", "delta": delta, "usage": {"output_tokens": 1}},
            {"type": "message_stop"},
        ]
        data = "".join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n" for e in events).encode()
        self.reply(200, "text/event-stream", data)


async def attachment(kind):
    content = [
        {"type": kind, "source": {"type": "url", "url": URL}},
        {"type": "text", "text": "A cake like this?"},
    ]
    yield {"type": "user", "message": {"role": "user", "content": content}, "parent_tool_use_id": None}


async def main():
    server = ThreadingHTTPServer(("127.0.0.1", 0), MessagesApi)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        env = {
            "ANTHROPIC_BASE_URL": f"http://127.0.0.1:{server.server_port}",
            "ANTHROPIC_API_KEY": "test",
            "CLAUDE_CONFIG_DIR": folder,
            "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1",
        }

        async def ask(name, prompt, session=None):
            api["requests"].clear()
            options = ClaudeAgentOptions(
                model="claude-opus-5-6", resume=session, cwd=folder, env=env, tools=[], setting_sources=[]
            )
            try:
                async for m in query(prompt=prompt, options=options):
                    if isinstance(m, ResultMessage):
                        session = m.session_id
                        print(f"  {name}: {m.result}  (last request {api['requests'][-1]})")
            except Exception:
                pass  # the SDK raises after an error result
            return session

        download = "Unable to download the file. Please verify the URL and try again."
        for title, kind, refusal in (
            ("Image URL", "image", download),
            ("PDF URL", "document", download),
            ("Control: another refusal text", "image", "Could not process image"),
        ):
            print(title)
            api.update(link_works=True, refusal=refusal)
            session = await ask("attachment", attachment(kind))
            api["link_works"] = False  # the link has expired
            await ask("text", "Are you open on Sunday?", session)
            await ask("/compact", "/compact", session)
            await ask("text", "Are you open on Sunday?", session)


asyncio.run(main())
