"""An approval is open, and the next release has another name for the middleware, or no approval any more."""

from langchain.agents import create_agent
from langchain.agents.middleware import HumanInTheLoopMiddleware
from langchain_core.language_models.fake_chat_models import GenericFakeChatModel
from langchain_core.messages import AIMessage, ToolMessage
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.types import Command

paid = []


def pay_deposit() -> str:
    """Pay the deposit."""
    paid.append(40.00)
    return "paid"


class Approval(HumanInTheLoopMiddleware):
    pass


class Model(GenericFakeChatModel):
    """Asks for the tool, then answers. Refuses an unanswered tool call, like the real APIs."""

    def bind_tools(self, tools, **kwargs):
        return self

    def _generate(self, messages, *args, **kwargs):
        asked = [call["id"] for m in messages if isinstance(m, AIMessage) for call in m.tool_calls]
        answered = [m.tool_call_id for m in messages if isinstance(m, ToolMessage)]
        if set(asked) - set(answered):
            raise ValueError("400: a tool call in the history has no result")
        text = AIMessage("The deposit is paid.")
        call = AIMessage("", tool_calls=[{"name": "pay_deposit", "args": {}, "id": "call_1"}])
        self.messages = iter([text if asked else call])
        return super()._generate(messages, *args, **kwargs)


def release(*middleware):
    model = Model(messages=iter([]))
    return create_agent(model, [pay_deposit], middleware=middleware, checkpointer=saver)


rules = {"pay_deposit": True}
yes = Command(resume={"decisions": [{"type": "approve"}]})
for title, december in (
    ("same middleware", [HumanInTheLoopMiddleware(interrupt_on=rules)]),
    ("subclass", [Approval(interrupt_on=rules)]),
    ("no approval any more", []),
):
    saver = InMemorySaver()
    config = {"configurable": {"thread_id": "1"}}
    paid.clear()
    release(HumanInTheLoopMiddleware(interrupt_on=rules)).invoke(
        {"messages": "Please pay the deposit"}, config
    )
    agent = release(*december)
    print(title)
    print("  yes:", repr(agent.invoke(yes, config)["messages"][-1].text), "| paid", paid)
    try:
        answer = agent.invoke({"messages": "Is it paid?"}, config)["messages"][-1].text
    except ValueError as error:
        answer = f"ValueError: {error}"
    print("  next message:", answer)
