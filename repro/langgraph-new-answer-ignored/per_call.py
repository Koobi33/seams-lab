"""The same with HumanInTheLoopMiddleware(interrupt_mode="per_call"): a reject runs the tool."""
from langchain.agents import create_agent
from langchain.agents.middleware import HumanInTheLoopMiddleware
from langchain.tools import tool
from langchain_core.language_models import BaseChatModel
from langchain_core.messages import AIMessage, ToolMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.types import Command

bank_is_down = True


@tool
def pay_deposit(booking: str) -> str:
    """Charges the deposit of a booking."""
    if bank_is_down:
        raise TimeoutError("the bank does not answer")
    print("the deposit is charged")
    return "The deposit is paid."


class ScriptedModel(BaseChatModel):
    """Asks for the payment, then repeats what the tool message says."""

    @property
    def _llm_type(self):
        return "scripted"

    def bind_tools(self, tools, **kwargs):
        return self

    def _generate(self, messages, stop=None, run_manager=None, **kwargs):
        if isinstance(messages[-1], ToolMessage):
            reply = AIMessage(messages[-1].text)
        else:
            reply = AIMessage("", tool_calls=[{"name": "pay_deposit", "args": {"booking": "31"}, "id": "call_1"}])
        return ChatResult(generations=[ChatGeneration(message=reply)])


agent = create_agent(
    ScriptedModel(),
    [pay_deposit],
    middleware=[HumanInTheLoopMiddleware(interrupt_on={"pay_deposit": True}, interrupt_mode="per_call")],
    checkpointer=InMemorySaver(),
)
config = {"configurable": {"thread_id": "1"}}

agent.invoke({"messages": [{"role": "user", "content": "Pay the deposit for booking 31."}]}, config)
(card,) = agent.get_state(config).interrupts
try:
    agent.invoke(Command(resume={card.id: {"type": "approve"}}), config)
except TimeoutError as error:
    print("TimeoutError:", error)

(card,) = agent.get_state(config).interrupts
print("still open:", card.value["name"])
bank_is_down = False
print(agent.invoke(Command(resume={card.id: {"type": "reject"}}), config)["messages"][-1].text)
