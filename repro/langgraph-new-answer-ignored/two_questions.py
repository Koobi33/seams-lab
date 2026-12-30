"""The new answer goes to the next question of the node, which nobody was asked yet."""
from typing import TypedDict

from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import START, StateGraph
from langgraph.types import Command, interrupt

hotel_is_down = True


class State(TypedDict, total=False):
    cancelled: str
    refunded: str


def cancel(state):
    cancelled = interrupt("Cancel the booking?")
    if hotel_is_down:
        raise ConnectionError("the hotel does not answer")
    return {"cancelled": cancelled, "refunded": interrupt("Give up the deposit?")}


builder = StateGraph(State)
builder.add_node("cancel", cancel)
builder.add_edge(START, "cancel")
graph = builder.compile(checkpointer=InMemorySaver())

for by_id in (False, True):
    config = {"configurable": {"thread_id": f"by_id={by_id}"}}
    hotel_is_down = True
    (card,) = graph.invoke({}, config)["__interrupt__"]
    try:
        graph.invoke(Command(resume={card.id: "yes"} if by_id else "yes"), config)
    except ConnectionError:
        hotel_is_down = False
    print(graph.invoke(Command(resume={card.id: "no"} if by_id else "no"), config))
