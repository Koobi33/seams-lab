"""SlackRunner starts the next message of a thread while a tool of the previous one still runs.

The session service then refuses the tool's result (StaleSessionError), and the agent never learns that the tool ran.
No Slack workspace and no API key needed: the Slack app and the model are stand-ins.
"""

import asyncio
import logging
import os
import tempfile
import warnings

from google.adk.agents import LlmAgent
from google.adk.integrations.slack import SlackRunner
from google.adk.models import BaseLlm, LlmResponse
from google.adk.runners import Runner
from google.adk.sessions import DatabaseSessionService
from google.genai import types

warnings.filterwarnings("ignore")
logging.disable(logging.CRITICAL)
charges = 0
paying = asyncio.Event()


async def pay_deposit() -> str:
    """Pays the deposit of 90.00."""
    global charges
    charges += 1
    paying.set()
    await asyncio.sleep(1)
    return "paid"


class Model(BaseLlm):
    """Pays when asked, unless the conversation already holds the result of a payment."""

    model: str = "stand-in"

    async def generate_content_async(self, llm_request, stream=False):
        parts = [part for content in llm_request.contents for part in content.parts]
        paid = any(part.function_response for part in parts)
        question = [part.text for part in parts if part.text][-1]
        if "pay the deposit" in question and not paid:
            part = types.Part.from_function_call(name="pay_deposit", args={})
        elif "breakfast" in question:
            part = types.Part(text="Breakfast is included.")
        else:
            part = types.Part(text="The deposit is paid." if paid else "The deposit is not paid.")
        yield LlmResponse(content=types.Content(role="model", parts=[part]))


class SlackApp:
    """Keeps the handlers that SlackRunner registers and prints what the user would see."""

    def __init__(self):
        self.client = self
        self.handlers = {}

    def event(self, name):
        return lambda handler: self.handlers.setdefault(name, handler)

    async def chat_update(self, *, channel, ts, text):
        print("  agent:", text)

    async def chat_delete(self, *, channel, ts):
        pass

    async def write(self, ts, text):
        async def say(text, thread_ts=None):
            if text != "_Thinking..._":
                print("  agent:", text)
            return {"ts": "1"}

        print("guest:", text)
        event = {"text": text, "user": "U1", "channel": "D1", "channel_type": "im", "thread_ts": "100.0", "ts": ts}
        await self.handlers["message"](event, say)


async def main():
    with tempfile.TemporaryDirectory() as folder:
        sessions = DatabaseSessionService("sqlite+aiosqlite:///" + os.path.join(folder, "chat.db"))
        agent = LlmAgent(name="desk", model=Model(), tools=[pay_deposit])
        app = SlackApp()
        SlackRunner(Runner(app_name="house", agent=agent, session_service=sessions, auto_create_session=True), app)

        first = asyncio.create_task(app.write("100.1", "Please pay the deposit."))
        await paying.wait()  # the guest writes again while the bank works
        await app.write("100.2", "Is breakfast included?")
        await first
        await app.write("100.3", "Is the deposit paid?")
        await app.write("100.4", "Then please pay the deposit.")
        print("charged:", charges)


asyncio.run(main())
