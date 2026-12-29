import asyncio

from agents import (
    Agent,
    RunConfig,
    Runner,
    RunState,
    SQLiteSession,
    function_tool,
    set_tracing_disabled,
)
from agents.testing import ScriptedModel, assistant_message, function_call
from openai.types.responses import ResponseReasoningItem

set_tracing_disabled(True)


def reasoning(item_id: str) -> ResponseReasoningItem:
    return ResponseReasoningItem(id=item_id, type="reasoning", summary=[])


@function_tool(needs_approval=True)
def pay_deposit() -> str:
    return "paid"


model = ScriptedModel(
    [
        [reasoning("rs_1"), assistant_message("Hello!")],
        [reasoning("rs_2"), function_call("pay_deposit", {}, call_id="call_1")],
        [assistant_message("The deposit is paid.")],
        [assistant_message("You're welcome.")],
    ]
)
agent = Agent(name="Bakery", model=model, tools=[pay_deposit])
omit = RunConfig(reasoning_item_id_policy="omit")


def sent_reasoning_ids() -> list[str | None]:
    return [i.get("id") for i in model.calls[-1].input if i.get("type") == "reasoning"]


async def main() -> None:
    session = SQLiteSession("maria")
    await Runner.run(agent, "Hi", session=session)
    paused = await Runner.run(agent, "Order a cake", session=session)
    saved = paused.to_state().to_string()

    # The app switches to "omit" while the approval is waiting.
    state = await RunState.from_string(agent, saved)
    state.approve(state.get_interruptions()[0])
    await Runner.run(agent, state, session=session, run_config=omit)
    print("resumed run:", sent_reasoning_ids())

    await Runner.run(agent, "Thanks", session=session, run_config=omit)
    print("new message:", sent_reasoning_ids())


asyncio.run(main())
