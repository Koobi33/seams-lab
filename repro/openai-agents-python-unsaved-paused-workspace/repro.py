"""An agent adds a row to a report, and the run pauses because sending the report needs approval.
The snapshot store refuses the upload at that moment. The run pauses as usual, and the approved command
then sends the report without the new row. No API key needed: the model is scripted."""

import asyncio
import io

from agents import RunConfig, Runner, RunState
from agents.sandbox import RemoteSnapshot, SandboxAgent, SandboxRunConfig
from agents.sandbox.capabilities import Shell
from agents.sandbox.sandboxes.unix_local import UnixLocalSandboxClient
from agents.sandbox.session import Dependencies
from agents.testing import ScriptedModel, assistant_message, function_call


class Store:
    """Stands in for S3."""

    def __init__(self):
        self.objects = {}
        self.available = True

    async def upload(self, id, data):
        if not self.available:
            raise ConnectionError("503 Service Unavailable")
        self.objects[id] = data.read()

    async def download(self, id):
        return io.BytesIO(self.objects[id])

    async def exists(self, id):
        return id in self.objects


def ask_before_sending(tools):
    async def needs_approval(_context, args, _call_id):
        return "sent to" in args["cmd"]

    tools.exec_command.needs_approval = needs_approval


def shell(cmd):
    return [function_call("exec_command", {"cmd": cmd}, call_id=cmd)]


def show(title, result):
    outputs = [item.output for item in result.new_items if item.type == "tool_call_output_item"]
    print(title)
    print("  " + outputs[-1].split("Output:\n")[-1].strip().replace("\n", "\n  "))


async def main():
    store = Store()
    config = RunConfig(
        tracing_disabled=True,
        sandbox=SandboxRunConfig(
            client=UnixLocalSandboxClient(dependencies=Dependencies().bind_value("store", store)),
            snapshot=RemoteSnapshot(id="books", client_dependency_key="store"),
        ),
    )
    model = ScriptedModel(
        [
            shell("echo January 100 >> report.csv; cat report.csv"),
            [assistant_message("Added.")],
            shell("echo February 90 >> report.csv; cat report.csv"),
            shell("echo sent to the client:; cat report.csv"),
            [assistant_message("Sent.")],
        ]
    )
    agent = SandboxAgent(name="Bookkeeper", capabilities=[Shell(configure_tools=ask_before_sending)], model=model)

    show("Add January.", await Runner.run(agent, "Add January.", run_config=config))

    store.available = False
    paused = await Runner.run(agent, "Add February and send the report.", run_config=config)
    store.available = True
    show("Add February and send the report.", paused)
    saved = paused.to_state().to_string()

    state = await RunState.from_string(agent, saved)
    state.approve(state.get_interruptions()[0])
    show("After the approval:", await Runner.run(agent, state, run_config=config))


asyncio.run(main())
