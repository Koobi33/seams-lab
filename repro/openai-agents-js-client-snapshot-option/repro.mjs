// An app keeps workspace snapshots in its own store, set on the sandbox client, so that any server can continue a run.
// A run writes a report on server 1 and pauses for an approval. The approval comes to server 2.
// No API key needed: the model is scripted.
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { run, RunState, setTracingDisabled, tool } from '@openai/agents';
import { InMemoryRemoteSnapshotStore, SandboxAgent } from '@openai/agents/sandbox';
import { UnixLocalSandboxClient } from '@openai/agents/sandbox/local';
import { assistantMessage, functionCall, ScriptedModel } from '@openai/agents/testing';

setTracingDisabled(true);

const store = new InMemoryRemoteSnapshotStore(); // S3 in a real app
let saves = 0;
const save = store.save.bind(store);
store.save = (args) => {
  saves++;
  return save(args);
};

// Each server has its own disk with the workspaces and the home folder, where the SDK keeps local snapshots by default.
const startServer = (name) => {
  const disk = mkdtempSync(join(tmpdir(), `${name}-`));
  const home = join(disk, 'home');
  const workspaceBaseDir = join(disk, 'workspaces');
  mkdirSync(home);
  mkdirSync(workspaceBaseDir);
  process.env.OPENAI_AGENTS_SANDBOX_SNAPSHOT_DIR = home;
  const client = new UnixLocalSandboxClient({ workspaceBaseDir, snapshot: { type: 'remote', store } });
  return { disk, home, client };
};

const agent = new SandboxAgent({
  name: 'Bookkeeper',
  tools: [
    tool({
      name: 'lock_month',
      description: 'Locks a month in the books.',
      parameters: z.object({ month: z.string() }),
      needsApproval: true,
      execute: async ({ month }) => `${month} is locked`,
    }),
  ],
  model: new ScriptedModel([
    [functionCall('exec_command', { cmd: 'echo "six rows" > report.csv' }, { callId: 'call_1' })],
    [functionCall('lock_month', { month: 'March' }, { callId: 'call_2' })],
    [assistantMessage('Done.')],
  ]),
});

const server1 = startServer('server-1');
const paused = await run(agent, 'Write the report and lock March.', { sandbox: { client: server1.client } });
const saved = paused.state.toString();
console.log(`snapshots in the store: ${saves}`);
console.log(`snapshots in the home folder of server 1: ${readdirSync(server1.home).length}`);

rmSync(server1.disk, { recursive: true }); // server 2 does not see the disk of server 1
const server2 = startServer('server-2');
const state = await RunState.fromString(agent, saved);
state.approve(state.getInterruptions()[0]);
const outcome = await run(agent, state, { sandbox: { client: server2.client } }).then(
  (result) => result.finalOutput,
  (error) => `${error.name}: ${error.message}`,
);
console.log(`server 2: ${outcome}`);
