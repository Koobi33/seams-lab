// The same loss with a RunState that was saved as text while a tool waited for approval.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { run, RunState, setTracingDisabled, tool } from '@openai/agents';
import { SandboxAgent } from '@openai/agents/sandbox';
import { UnixLocalSandboxClient } from '@openai/agents/sandbox/local';
import { assistantMessage, functionCall, modelError, ScriptedModel } from '@openai/agents/testing';

setTracingDisabled(true);

const sandbox = {
  client: new UnixLocalSandboxClient(),
  snapshot: { type: 'local', baseDir: mkdtempSync(join(tmpdir(), 'snapshots-')) },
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
    [functionCall('exec_command', { cmd: 'echo "nine rows" > report.csv' }, { callId: 'call_1' })],
    [functionCall('lock_month', { month: 'March' }, { callId: 'call_2' })],
    modelError(new Error('503 The model is overloaded')),
    [functionCall('exec_command', { cmd: 'cat report.csv' }, { callId: 'call_3' })],
    [assistantMessage('Done.')],
  ]),
});

const paused = await run(agent, 'Write the report and lock March.', { sandbox });
const saved = paused.state.toString();

for (let attempt = 1; attempt <= 2; attempt++) {
  const state = await RunState.fromString(agent, saved);
  for (const interruption of state.getInterruptions()) state.approve(interruption);
  const outcome = await run(agent, state, { sandbox }).then(
    (result) => result.finalOutput,
    (error) => `${error.name}: ${error.message}`,
  );
  console.log(`attempt ${attempt}: ${outcome}`);
}
