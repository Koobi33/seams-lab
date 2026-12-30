"""Manual run_compaction() in the default "auto" mode deletes a message that another request saved during the run.

python repro.py          "auto": the message is gone
python repro.py input    compaction_mode="input": the message stays

No API key needed. The compact stand-in returns the messages that the request covers.
"""

import asyncio
import os
import sys
import tempfile
from types import SimpleNamespace

from agents import Agent, Runner, SQLiteSession, set_tracing_disabled
from agents.memory import OpenAIResponsesCompactionSession
from agents.testing import ModelStep, ScriptedModel, assistant_message

set_tracing_disabled(True)
mode = sys.argv[1] if len(sys.argv) > 1 else "auto"
chains = {}  # response id -> the messages in its chain


def text(item):
    if item.get("type") == "compaction":
        return item["encrypted_content"]
    return item["content"] if isinstance(item["content"], str) else item["content"][0]["text"]


def answer(response_id, seconds):
    async def respond(call):
        chains[response_id] = [text(item) for item in call.input] + ["Noted."]
        await asyncio.sleep(seconds)
        return ModelStep(output=[assistant_message("Noted.")], response_id=response_id)

    return ModelStep.respond(respond)


async def compact(model, previous_response_id=None, input=None):
    if previous_response_id:
        print(f"compact request: previous_response_id={previous_response_id}")
        messages = chains[previous_response_id]
    else:
        print(f"compact request: input with {len(input)} items")
        messages = [text(item) for item in input]
    await asyncio.sleep(0.3)
    summary = {"type": "compaction", "id": "cmp_1", "encrypted_content": " / ".join(messages)}
    return SimpleNamespace(output=[summary], usage=None)


agent = Agent(name="House", model=ScriptedModel([answer("resp_1", 0.3), answer("resp_2", 1.0)]))


async def main():
    with tempfile.TemporaryDirectory() as folder:

        def open_chat():  # each web request opens the stored chat
            return OpenAIResponsesCompactionSession(
                session_id="chat",
                underlying_session=SQLiteSession("chat", os.path.join(folder, "chats.db")),
                client=SimpleNamespace(responses=SimpleNamespace(compact=compact)),
                compaction_mode=mode,
                should_trigger_compaction=lambda _: False,
            )

        async def laptop():
            session = open_chat()
            await Runner.run(agent, "Dinner for two, please.", session=session)
            await session.run_compaction({"force": True})

        async def phone():  # saved during the laptop's run, answered after its compaction
            await asyncio.sleep(0.1)
            await Runner.run(agent, "My sister is allergic to nuts.", session=open_chat())

        await asyncio.gather(laptop(), phone())
        for item in await open_chat().get_items():
            print("stored:", item.get("type") or item["role"], "|", text(item))


asyncio.run(main())
