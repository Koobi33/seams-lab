import asyncio
from pathlib import Path
from tempfile import mkdtemp

from agents import Runner, set_tracing_disabled
from agents.run import RunConfig
from agents.sandbox import LocalSnapshotSpec, SandboxAgent, SandboxRunConfig
from agents.sandbox.capabilities import Shell
from agents.sandbox.sandboxes.unix_local import UnixLocalSandboxClient
from agents.testing import ScriptedModel, assistant_message, function_call

set_tracing_disabled(True)
folder = Path(mkdtemp())

# "Start from a snapshot" from docs/sandbox/guide.md
run_config = RunConfig(
    sandbox=SandboxRunConfig(
        client=UnixLocalSandboxClient(),
        snapshot=LocalSnapshotSpec(base_path=folder),
    ),
)


async def run(command: str) -> None:
    call = function_call("exec_command", {"cmd": command}, call_id="call_1")
    model = ScriptedModel([[call], [assistant_message("done")]])
    agent = SandboxAgent(name="Desk", model=model, capabilities=[Shell()])
    result = await Runner.run(agent, command, run_config=run_config)
    output = next(i.output for i in result.new_items if i.type == "tool_call_output_item")
    print(f"{command!r} -> {output.splitlines()[-1]!r}")


async def main() -> None:
    await run("echo hello > notes.txt; ls")
    await run("cat notes.txt")
    print("saved archives:", len(list(folder.glob("*.tar"))))


asyncio.run(main())
