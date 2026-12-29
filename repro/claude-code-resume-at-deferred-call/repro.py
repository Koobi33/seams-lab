"""An app goes back to a message before a deferred tool call that nobody answered, and the chat is one answer behind from then on.

pip install claude-agent-sdk==0.2.205 && python repro.py
No API key and no network: the model is a stub on localhost that answers "Reply to: <the last user message>".
"""
import asyncio, http.server, json, os, tempfile, threading, uuid

from claude_agent_sdk import ClaudeAgentOptions, ClaudeSDKClient, HookMatcher, ResultMessage, get_session_messages, query

DIR = os.path.realpath(tempfile.mkdtemp())
os.environ["CLAUDE_CONFIG_DIR"] = DIR + "/config"  # get_session_messages reads it too


def last_user_text(body):
    content = [m for m in body["messages"] if m["role"] == "user"][-1]["content"]
    blocks = [{"type": "text", "text": content}] if isinstance(content, str) else content
    return " + ".join(b.get("text", b["type"]) for b in blocks if not b.get("text", "").startswith("<system-reminder>"))


class Model(http.server.BaseHTTPRequestHandler):
    """Stands in for the Messages API. "Book a room" gets a Bash call, everything else gets text."""

    def log_message(self, *args): pass

    def do_HEAD(self): self.send_response(200); self.end_headers()

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        text = last_user_text(body)
        call = text == "Book a room"
        block = {"type": "tool_use", "id": f"toolu_{uuid.uuid4().hex}", "name": "Bash", "input": {}} if call else {"type": "text", "text": ""}
        delta = {"type": "input_json_delta", "partial_json": '{"command": "echo booked"}'} if call else {"type": "text_delta", "text": f"Reply to: {text}"}
        message = {"id": f"msg_{uuid.uuid4().hex}", "type": "message", "role": "assistant", "model": body["model"], "content": [],
                   "stop_reason": None, "stop_sequence": None, "usage": {"input_tokens": 1, "output_tokens": 1}}
        events = [{"type": "message_start", "message": message},
                  {"type": "content_block_start", "index": 0, "content_block": block},
                  {"type": "content_block_delta", "index": 0, "delta": delta},
                  {"type": "content_block_stop", "index": 0},
                  {"type": "message_delta", "delta": {"stop_reason": "tool_use" if call else "end_turn", "stop_sequence": None}, "usage": {"output_tokens": 1}},
                  {"type": "message_stop"}]
        self.send_response(200); self.send_header("content-type", "text/event-stream"); self.end_headers()
        self.wfile.write("".join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n" for e in events).encode())


server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Model)
threading.Thread(target=server.serve_forever, daemon=True).start()


async def defer(hook_input, tool_use_id, context):
    return {"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "defer"}}


def options(env={}, **more):
    return ClaudeAgentOptions(cwd=DIR, setting_sources=[], hooks={"PreToolUse": [HookMatcher(hooks=[defer])]}, **more, env={
        "HOME": DIR, "CLAUDE_CONFIG_DIR": DIR + "/config", "ANTHROPIC_API_KEY": "stub", "ANTHROPIC_BASE_URL": f"http://127.0.0.1:{server.server_port}", **env})


async def ask(prompt, **more):
    return [m async for m in query(prompt=prompt, options=options(**more)) if isinstance(m, ResultMessage)][-1]


async def chat(title, second_message, env={}):
    session = (await ask("Hello")).session_id
    hello = get_session_messages(session, directory=DIR)[-1].uuid
    stop = (await ask(second_message, resume=session)).stop_reason
    print(f"\n{title} (the removed turn ended with {stop})")
    async with ClaudeSDKClient(options(env, resume=session, resume_session_at=hello, fork_session=True)) as client:
        for prompt in ("What is the wifi password?", "When is breakfast?", "Is there a pool?"):
            await client.query(prompt)
            async for m in client.receive_response():
                if isinstance(m, ResultMessage): print(f"  {prompt:27} -> {m.result}")


async def main():
    await chat("Back to a message before an open deferred call", "Book a room")
    await chat("Control: no deferred call", "Tell me a joke")
    await chat("Workaround: CLAUDE_CODE_DISABLE_DEFERRED_TOOL_RESUME=1", "Book a room", {"CLAUDE_CODE_DISABLE_DEFERRED_TOOL_RESUME": "1"})

asyncio.run(main())
