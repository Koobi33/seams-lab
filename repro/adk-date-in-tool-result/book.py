"""Google ADK: a tool returns the date it was given. The booking is made, then the run fails."""
import asyncio
import datetime
import json
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from google.adk.agents import LlmAgent
from google.adk.models.google_llm import Gemini
from google.adk.runners import InMemoryRunner


class GeminiStandIn(BaseHTTPRequestHandler):
    """Asks for one booking, then answers."""

    def do_POST(self):
        request = self.rfile.read(int(self.headers["Content-Length"])).decode()
        if '"functionResponse"' in request:
            part = {"text": "Your visit is booked."}
        else:
            part = {"functionCall": {"name": "book", "args": {"day": "2027-03-01"}}}
        answer = {
            "candidates": [{"content": {"role": "model", "parts": [part]}, "finishReason": "STOP"}],
            "usageMetadata": {"promptTokenCount": 1, "candidatesTokenCount": 1, "totalTokenCount": 2},
        }
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(answer).encode())

    def log_message(self, *args):
        pass


bookings = []


def book(day: datetime.date) -> dict:
    """Books a visit to the clinic."""
    bookings.append(day)
    return {"status": "booked", "day": day}


async def main():
    server = ThreadingHTTPServer(("127.0.0.1", 0), GeminiStandIn)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    os.environ["GOOGLE_API_KEY"] = "not-a-key"
    model = Gemini(model="gemini-3.8-flash", base_url=f"http://127.0.0.1:{server.server_port}")
    runner = InMemoryRunner(agent=LlmAgent(name="clinic", model=model, tools=[book]))
    try:
        events = await runner.run_debug("Book me for the 1st of March.", quiet=True)
        print("answer:  ", events[-1].content.parts[0].text)
    except TypeError as error:
        print("run failed: TypeError:", error)
    print("bookings:", [str(day) for day in bookings])


asyncio.run(main())
