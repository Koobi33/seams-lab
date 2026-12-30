// The app keeps the sandbox state of a chat between messages. One run fails on a model error,
// and from then on no run can start from that state: the SDK has deleted the snapshot it names.
// No API key needed: the model is scripted.
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run, setTracingDisabled } from '@openai/agents';
import { Manifest, SandboxAgent } from '@openai/agents/sandbox';
import { UnixLocalSandboxClient } from '@openai/agents/sandbox/local';
import { assistantMessage, modelError, ScriptedModel } from '@openai/agents/testing';

setTracingDisabled(true);

const baseDir = mkdtempSync(join(tmpdir(), 'snapshots-'));
const client = new UnixLocalSandboxClient({ snapshot: { type: 'local', baseDir } });

// An earlier message left a file in the workspace. The app saves the state, then closes the session.
const session = await client.create({ manifest: new Manifest() });
await session.execCommand({ cmd: 'echo "six rows" > report.csv' });
const saved = JSON.stringify(await client.serializeSessionState(session.state));
await session.close();

const agent = new SandboxAgent({
  name: 'Bookkeeper',
  model: new ScriptedModel([
    modelError(new Error('503 The model is overloaded')),
    [assistantMessage('Done.')],
    [assistantMessage('Done.')],
  ]),
});

for (let attempt = 1; attempt <= 3; attempt++) {
  const sessionState = await client.deserializeSessionState(JSON.parse(saved));
  const outcome = await run(agent, 'Add the March rows.', { sandbox: { client, sessionState } }).then(
    (result) => result.finalOutput,
    (error) => `${error.name}: ${error.message}`,
  );
  console.log(`attempt ${attempt}: ${outcome}`);
  console.log(`           snapshot of the saved state exists: ${existsSync(JSON.parse(saved).snapshot.path)}`);
}
