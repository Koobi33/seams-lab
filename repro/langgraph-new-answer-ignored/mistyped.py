"""The answer itself makes the node fail. No later answer can correct it."""
from typing import TypedDict

from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import START, StateGraph
from langgraph.types import Command, interrupt


class State(TypedDict, total=False):
    sent_to: str


def send_invoice(state):
    address = interrupt("Where should the invoice go?")
    if address != "ana@example.com":
        raise ConnectionError(f"the mail server refuses {address}")
    return {"sent_to": address}


builder = StateGraph(State)
builder.add_node("send_invoice", send_invoice)
builder.add_edge(START, "send_invoice")
graph = builder.compile(checkpointer=InMemorySaver())
config = {"configurable": {"thread_id": "1"}}


def answer(resume):
    try:
        print(f"{resume} -> {graph.invoke(Command(resume=resume), config)}")
    except ConnectionError as error:
        print(f"{resume} -> {error}")


(card,) = graph.invoke({}, config)["__interrupt__"]
answer("ana@exmaple.com")
answer("ana@example.com")
answer("ana@example.com")
answer({card.id: "ana@example.com"})

# The way out: replay the checkpoint, then the node asks again.
graph.invoke(None, graph.get_state(config).config)
answer("ana@example.com")
