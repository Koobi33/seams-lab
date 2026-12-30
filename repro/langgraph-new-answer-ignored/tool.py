"""The same in create_agent, with a tool that calls interrupt() as in the "Interrupts in tools" guide."""
from langchain.agents import create_agent
from langchain.tools import tool
from langchain_core.language_models import BaseChatModel
from langchain_core.messages import AIMessage, ToolMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.types import Command, interrupt

bank_is_down = True


@tool
def pay_deposit(booking: str) -> str:
    """Charges the deposit of a booking."""
    response = interrupt({"action": "pay_deposit", "booking": booking})
    print("the tool gets", response)
    if response["action"] != "approve":
        return "Payment cancelled by the user."
    if bank_is_down:
        raise TimeoutError("the bank does not answer")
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


agent = create_agent(ScriptedModel(), [pay_deposit], checkpointer=InMemorySaver())
config = {"configurable": {"thread_id": "1"}}

agent.invoke({"messages": [{"role": "user", "content": "Pay the deposit for booking 31."}]}, config)
try:
    agent.invoke(Command(resume={"action": "approve"}), config)
except TimeoutError as error:
    print("TimeoutError:", error)
print("still open:", [i.value for i in agent.get_state(config).interrupts])

bank_is_down = False
print(agent.invoke(Command(resume={"action": "reject"}), config)["messages"][-1].text)
