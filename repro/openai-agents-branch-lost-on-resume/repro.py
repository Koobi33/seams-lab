"""An approval is resumed with a new AdvancedSQLiteSession on the same session ID and database file.

python repro.py          as in the sessions guide: the tool result is saved on "main", its call stays on the branch
python repro.py switch   calls switch_to_branch() after opening the session: everything stays on the branch

No API key needed, the model is scripted.
"""

import asyncio
import os
import sys
import tempfile

from agents import Agent, Runner, RunState, function_tool, set_tracing_disabled
from agents.extensions.memory import AdvancedSQLiteSession
from agents.testing import ScriptedModel, assistant_message, function_call

set_tracing_disabled(True)


@function_tool(needs_approval=True)
def book_room(day: str) -> str:
    return f"Booked for {day}."


model = ScriptedModel(
    [
        [assistant_message("January 12 is full.")],
        [function_call("book_room", {"day": "January 13"}, call_id="call_1")],
        [assistant_message("Booked for January 13.")],
        [assistant_message("See you soon!")],
    ]
)
agent = Agent(name="Hotel", model=model, tools=[book_room])


def short(items):
    return [item.get("type") or f"{item['role']}: {item['content']}" for item in items]


async def main():
    with tempfile.TemporaryDirectory() as folder:

        def open_chat():  # each web request opens the stored chat
            path = os.path.join(folder, "chats.db")
            return AdvancedSQLiteSession(session_id="chat", db_path=path, create_tables=True)

        session = open_chat()
        await Runner.run(agent, "A room for January 12, please.", session=session)
        branch = await session.create_branch_from_turn(1)  # the guest edits the message
        paused = await Runner.run(agent, "A room for January 13, please.", session=session)
        saved = paused.to_state().to_string()

        session = open_chat()  # the approval comes in another web request
        if "switch" in sys.argv:
            await session.switch_to_branch(branch)
        state = await RunState.from_string(agent, saved)
        state.approve(state.get_interruptions()[0])
        await Runner.run(agent, state, session=session)
        print("branch:", short(await session.get_items(branch_id=branch)))
        print("main:  ", short(await session.get_items(branch_id="main")))

        await Runner.run(agent, "Thanks!", session=session)
        print("next request:", short(model.last_call.input))


asyncio.run(main())
