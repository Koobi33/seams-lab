"""100 parallel nodes, the process is killed after 50 of them have finished, then the run is resumed.

Every node writes its number to a file, like a payment that must not be made twice.
pip install langgraph langgraph-checkpoint-sqlite
"""

import asyncio
import operator
import pathlib
import subprocess
import sys
import tempfile
import time
from typing import Annotated, TypedDict

from langgraph.checkpoint.sqlite import SqliteSaver
from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver
from langgraph.graph import START, StateGraph
from langgraph.types import Send


class State(TypedDict):
    paid: Annotated[list[int], operator.add]


def seconds(n):
    return 0.05 if n < 50 else 0.5


def paid(folder, n):
    with open(f"{folder}/payments", "a") as f:
        f.write(f"{n}\n")
    return {"paid": [n]}


def builder(node):
    return (
        StateGraph(State)
        .add_node("pay", node)
        .add_conditional_edges(START, lambda _: [Send("pay", {"n": n}) for n in range(100)], ["pay"])
    )


def run(folder, value, config):
    def pay(order):
        time.sleep(seconds(order["n"]))
        return paid(folder, order["n"])

    with SqliteSaver.from_conn_string(f"{folder}/checkpoints.db") as saver:
        builder(pay).compile(checkpointer=saver).invoke(value, config, durability="sync")


async def arun(folder, value, config):
    async def pay(order):
        await asyncio.sleep(seconds(order["n"]))
        return paid(folder, order["n"])

    async with AsyncSqliteSaver.from_conn_string(f"{folder}/checkpoints.db") as saver:
        await builder(pay).compile(checkpointer=saver).ainvoke(value, config, durability="sync")


if __name__ == "__main__":
    if len(sys.argv) > 1:
        method, limit, folder, phase = sys.argv[1:]
        config = {"configurable": {"thread_id": "1"}}
        if limit != "None":
            config["max_concurrency"] = int(limit)
        args = (folder, {"paid": []} if phase == "start" else None, config)
        run(*args) if method == "invoke" else asyncio.run(arun(*args))
        sys.exit()
    for method, limit in [("invoke", None), ("invoke", 100), ("ainvoke", 5), ("ainvoke", None)]:
        folder = tempfile.mkdtemp()
        file = pathlib.Path(folder, "payments")
        file.touch()
        args = [sys.executable, __file__, method, str(limit), folder]
        child = subprocess.Popen([*args, "start"])
        while len(file.read_text().split()) < 50:
            time.sleep(0.01)
        time.sleep(0.2)
        child.kill()
        child.wait()
        before = file.read_text().split()
        subprocess.run([*args, "resume"], check=True)
        after = file.read_text().split()[len(before) :]
        again = len(set(before) & set(after))
        print(f"{method}, max_concurrency={limit}: {len(before)} finished before the crash, {again} of them ran again")
