"""How the node stopped matters: after a node timeout or a cancelled ainvoke() the new answer is used, after a cancelled chat stream it isn't."""
import asyncio
from typing import TypedDict

from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import START, StateGraph
from langgraph.types import Command, interrupt

bank_is_slow = True


class State(TypedDict, total=False):
    paid: bool


async def pay(state):
    approved = interrupt("Pay the deposit of 40.00?")
    print("  the node gets", approved)
    if approved and bank_is_slow:
        await asyncio.sleep(5)
    return {"paid": approved}


async def by_invoke(graph, config):
    await graph.ainvoke(Command(resume=True), config)


async def by_stream(graph, config):
    async for _ in graph.astream(Command(resume=True), config, stream_mode="messages"):
        pass


async def case(title, answer, node_timeout, run_timeout):
    global bank_is_slow
    builder = StateGraph(State)
    builder.add_node("pay", pay, timeout=node_timeout)
    builder.add_edge(START, "pay")
    graph = builder.compile(checkpointer=InMemorySaver())
    config = {"configurable": {"thread_id": "1"}}

    print(title)
    bank_is_slow = True
    await graph.ainvoke({}, config)
    try:
        await asyncio.wait_for(answer(graph, config), run_timeout)
    except Exception as error:
        print(" ", type(error).__name__)
    bank_is_slow = False
    print(" ", await graph.ainvoke(Command(resume=False), config))


asyncio.run(case("node timeout", by_invoke, 0.2, None))
asyncio.run(case("cancelled ainvoke()", by_invoke, None, 0.2))
asyncio.run(case('cancelled astream(stream_mode="messages")', by_stream, None, 0.2))
