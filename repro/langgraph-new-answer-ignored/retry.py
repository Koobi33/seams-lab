"""The documented retry after an error, invoke(None, config), goes on with the answer that the node already got."""
from typing import TypedDict

from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import START, StateGraph
from langgraph.types import Command, interrupt

bank_is_down = True


class State(TypedDict, total=False):
    paid: bool


def pay(state):
    approved = interrupt("Pay the deposit of 40.00?")
    print("  the node gets", approved)
    if approved and bank_is_down:
        raise TimeoutError("the bank does not answer")
    return {"paid": approved}


builder = StateGraph(State)
builder.add_node("pay", pay)
builder.add_edge(START, "pay")
graph = builder.compile(checkpointer=InMemorySaver())

for by_id, durability in ((False, "async"), (True, "async"), (False, "exit"), (True, "exit")):
    print(f"resume by {'id' if by_id else 'value'}, durability={durability}")
    config = {"configurable": {"thread_id": f"{by_id} {durability}"}}
    bank_is_down = True
    (card,) = graph.invoke({}, config, durability=durability)["__interrupt__"]
    try:
        graph.invoke(Command(resume={card.id: True} if by_id else True), config, durability=durability)
    except TimeoutError:
        bank_is_down = False
    result = graph.invoke(None, config, durability=durability)
    print("  asks again:" if "__interrupt__" in result else "  done:", result)
