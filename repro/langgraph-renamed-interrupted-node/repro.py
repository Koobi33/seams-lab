from typing import TypedDict

from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import START, StateGraph
from langgraph.types import Command, interrupt


class State(TypedDict, total=False):
    order: str
    paid: bool


def approve(state):
    return {"paid": interrupt("Pay the deposit of 40.00?")}


saver = InMemorySaver()
config = {"configurable": {"thread_id": "1"}}


def release(node):
    builder = StateGraph(State)
    builder.add_node(node, approve)
    builder.add_edge(START, node)
    return builder.compile(checkpointer=saver)


release("ask").invoke({"order": "cake"}, config)  # waits at interrupt()

graph = release("approve")  # the next release renames the node
print(graph.get_state(config).next)
print(graph.invoke(Command(resume=True), config))
