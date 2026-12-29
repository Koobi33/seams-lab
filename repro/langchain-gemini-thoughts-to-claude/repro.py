"""LangChain: after one Gemini answer with thoughts, Claude refuses the rest of the chat. See README.md."""

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from langchain.agents import create_agent
from langchain.agents.middleware import ModelFallbackMiddleware
from langchain_anthropic import ChatAnthropic
from langchain_core.messages import HumanMessage
from langchain_google_genai import ChatGoogleGenerativeAI

down = set()  # providers that are overloaded right now
refusals = []  # what Claude said about the history


def claude(body):
    # https://platform.claude.com/docs/en/build-with-claude/thinking-troubleshooting#missing-signature
    for i, message in enumerate(body["messages"]):
        for j, block in enumerate(message["content"] if isinstance(message["content"], list) else []):
            if block["type"] == "thinking" and "signature" not in block:
                refusals.append(f"messages.{i}.content.{j}.thinking.signature: Field required")
                return 400, {"type": "error", "error": {"type": "invalid_request_error", "message": refusals[-1]}}
    if "claude" in down:
        return 529, {"type": "error", "error": {"type": "overloaded_error", "message": "Overloaded"}}
    return 200, {
        "id": "msg_1", "type": "message", "role": "assistant", "model": body["model"], "stop_reason": "end_turn",
        "content": [{"type": "text", "text": "Claude's answer."}], "usage": {"input_tokens": 1, "output_tokens": 1},
    }


def gemini(body):
    if "gemini" in down:
        return 503, {"error": {"code": 503, "status": "UNAVAILABLE", "message": "The model is overloaded."}}
    parts = [{"text": "Let me think.", "thought": True}, {"text": "Gemini's answer.", "thoughtSignature": "c2lnbmF0dXJl"}]
    return 200, {"candidates": [{"content": {"role": "model", "parts": parts}, "finishReason": "STOP", "index": 0}]}


class Api(BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        status, answer = (claude if "/messages" in self.path else gemini)(body)
        data = json.dumps(answer).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


server = ThreadingHTTPServer(("127.0.0.1", 0), Api)
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{server.server_port}"

opus = ChatAnthropic(model="claude-opus-5-6", api_key="x", base_url=url, max_retries=0)
flash = ChatGoogleGenerativeAI(model="gemini-3.8-flash", api_key="x", base_url=url, max_retries=0, include_thoughts=True)


def chat(title, main, backup, outage):
    """Four questions in one chat; the main model is overloaded on the second one."""
    print(title)
    agent = create_agent(main, middleware=[ModelFallbackMiddleware(backup)])
    history = []
    for turn in range(1, 5):
        down.clear()
        refusals.clear()
        if turn == 2:
            down.add(outage)
        history.append(HumanMessage(f"Question {turn}"))
        try:
            history = agent.invoke({"messages": history})["messages"]
            result = history[-1].text
        except Exception as error:
            history.pop()
            result = type(error).__name__
        note = f"  (Claude: 400 {refusals[-1]})" if refusals else ""
        print(f"  question {turn}{', ' + outage + ' is overloaded' if turn == 2 else ''}: {result}{note}")


chat("Claude with Gemini as the backup", opus, flash, "claude")
chat("Gemini with Claude as the backup", flash, opus, "gemini")
