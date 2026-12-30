"""The answer is on the page and the runner is saving the sandbox workspace. The task that reads the stream
is cancelled, as a web server does when the browser tab is closed. The save is cancelled too, the workspace
is deleted, and nothing is logged. No API key needed: the model is scripted."""

import asyncio
import io
import logging

from agents import RunConfig, Runner
from agents.sandbox import RemoteSnapshot, SandboxAgent, SandboxRunConfig
from agents.sandbox.sandboxes.unix_local import UnixLocalSandboxClient
from agents.sandbox.session.dependencies import Dependencies
from agents.testing import ScriptedModel, assistant_message, function_call

logging.basicConfig(level=logging.INFO)


class Store:
    """Stands in for S3 or a database: an upload takes a moment."""

    def __init__(self):
        self.saved = {}
        self.uploading = asyncio.Event()

    async def upload(self, id, stream):
        data = stream.read()
        self.uploading.set()
        await asyncio.sleep(0.2)
        self.saved[id] = data

    async def exists(self, id):
        return id in self.saved

    async def download(self, id):
        return io.BytesIO(self.saved[id])


async def answer(command, config):
    agent = SandboxAgent(
        name="Assistant",
        model=ScriptedModel(
            [
                [function_call("exec_command", {"cmd": command}, call_id="call_1")],
                [assistant_message("Done.")],
            ]
        ),
    )
    async for event in Runner.run_streamed(agent, "Go on.", run_config=config).stream_events():
        if event.type == "run_item_stream_event" and event.name == "tool_output":
            print("  shell:", event.item.output.splitlines()[-1])
        if event.type == "run_item_stream_event" and event.name == "message_output_created":
            print("  the answer is on the page")


async def main():
    store = Store()
    client = UnixLocalSandboxClient(dependencies=Dependencies().bind_value("store", store))
    snapshot = RemoteSnapshot(id="chat-1", client_dependency_key="store")
    config = RunConfig(
        tracing_disabled=True, sandbox=SandboxRunConfig(client=client, snapshot=snapshot)
    )

    print("first message")
    reader = asyncio.create_task(answer("echo 'nine rows' > report.csv; cat report.csv", config))
    await store.uploading.wait()
    reader.cancel()  # the tab is closed
    await asyncio.wait([reader])
    await asyncio.sleep(1)
    print("  saved:", list(store.saved) or "nothing")

    print("next message")
    await answer("cat report.csv 2>&1", config)


asyncio.run(main())
