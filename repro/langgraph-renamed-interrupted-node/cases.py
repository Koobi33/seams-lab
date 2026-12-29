"""A thread waits at interrupt() in node "ask". The next release renamed or removed that node. Every way to resume."""

import asyncio
from typing import TypedDict

from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import START, StateGraph
from langgraph.types import Command, interrupt


class State(TypedDict, total=False):
    order: str
    paid: bool


config = {"configurable": {"thread_id": "1"}}
paid = []


def approve(state):
    answer = interrupt("Pay the deposit of 40.00?")
    paid.append(answer)
    return {"paid": answer}


def thank(state):
    return {}


def release(saver, *nodes):
    builder = StateGraph(State)
    previous = START
    for name in nodes:
        builder.add_node(name, thank if name == "thank" else approve)
        builder.add_edge(previous, name)
        previous = name
    return builder.compile(checkpointer=saver)


RESUME = {
    "invoke, by value": lambda graph, card: graph.invoke(Command(resume=True), config),
    "invoke, by interrupt id": lambda graph, card: graph.invoke(Command(resume={card: True}), config),
    "invoke(None)": lambda graph, card: graph.invoke(None, config),
    "stream": lambda graph, card: list(graph.stream(Command(resume=True), config)),
    "ainvoke": lambda graph, card: asyncio.run(graph.ainvoke(Command(resume=True), config)),
}

for title, nodes in (
    ("same node", ("ask", "thank")),
    ("renamed", ("approve", "thank")),
    ("removed", ("thank",)),
):
    print(title)
    for name, resume in RESUME.items():
        saver = InMemorySaver()
        paid.clear()
        card = release(saver, "ask", "thank").invoke({"order": "cake"}, config)["__interrupt__"][0].id
        try:
            result = resume(release(saver, *nodes), card)
        except Exception as error:
            result = f"{type(error).__name__}: {error}"
        print(f"  {name:24} answer reached the node: {len(paid)}  result: {str(result)[:70]}")
