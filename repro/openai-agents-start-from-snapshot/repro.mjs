import { Runner } from "@openai/agents";
import { InMemoryRemoteSnapshotStore, SandboxAgent, shell } from "@openai/agents/sandbox";
import { UnixLocalSandboxClient } from "@openai/agents/sandbox/local";
import { assistantMessage, functionCall, ScriptedModel } from "@openai/agents/testing";

// "Start from a snapshot" from guides/sandbox-agents/concepts: sandbox: { client, snapshot }
const store = new InMemoryRemoteSnapshotStore();
const sandbox = {
  client: new UnixLocalSandboxClient(),
  snapshot: { type: "remote", id: "my-project", store },
};

async function run(command) {
  const model = new ScriptedModel([
    [functionCall("exec_command", { cmd: command }, { callId: "call_1" })],
    [assistantMessage("done")],
  ]);
  const agent = new SandboxAgent({ name: "Desk", model, capabilities: [shell()] });
  const result = await new Runner({ tracingDisabled: true }).run(agent, command, { sandbox });
  const { output } = result.newItems.find((item) => item.type === "tool_call_output_item");
  const { data } = await store.load({ id: "my-project" });
  console.log(`${command} -> ${String(output.text ?? output).trim().split("\n").at(-1)}`);
  console.log(`  saved snapshot: ${data.length} bytes, ${Buffer.from(data).includes("notes.txt") ? "has" : "does not have"} notes.txt`);
}

await run("echo hello > notes.txt; ls");
await run("cat notes.txt 2>&1");
