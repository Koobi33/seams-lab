from typing import TypedDict

from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import START, StateGraph
from langgraph.types import Command, interrupt

bank_is_down = True


class State(TypedDict, total=False):
    paid: bool


def pay(state):
    approved = interrupt("Pay the deposit of 40.00?")
    print("the node gets", approved)
    if approved and bank_is_down:
        raise TimeoutError("the bank does not answer")
    return {"paid": approved}


builder = StateGraph(State)
builder.add_node("pay", pay)
builder.add_edge(START, "pay")
graph = builder.compile(checkpointer=InMemorySaver())
config = {"configurable": {"thread_id": "1"}}

graph.invoke({}, config)
try:
    graph.invoke(Command(resume=True), config)
except TimeoutError as error:
    print("TimeoutError:", error)
print("still open:", [i.value for i in graph.get_state(config).interrupts])

bank_is_down = False
print(graph.invoke(Command(resume=False), config))
