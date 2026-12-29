// One chat, streamed answers, one live sandbox session, memory() on. The user writes again while the SDK is still turning the previous run into memory.
// No API key needed: the model is ScriptedModel, phase 1 of the memory takes it one second.
import { MemorySession, Runner } from '@openai/agents';
import { filesystem, memory, SandboxAgent, shell } from '@openai/agents/sandbox';
import { UnixLocalSandboxClient } from '@openai/agents/sandbox/local';
import { assistantMessage, modelResponder, ScriptedModel } from '@openai/agents/testing';
import { readdirSync } from 'node:fs';

const pause = Number(process.argv[2] ?? 300); // the user answers this many ms after the text is on the screen
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const model = new ScriptedModel(
  Array(20).fill(
    modelResponder(async ({ request }) => {
      if (!request.systemInstructions?.includes('Memory Writing Agent: Phase 1')) return [assistantMessage('Noted.')];
      await wait(1000);
      return [assistantMessage(JSON.stringify({ rollout_slug: 'guest', rollout_summary: 'A fact.', raw_memory: '- a fact' }))];
    }),
  ),
);
const runner = new Runner({ modelProvider: { getModel: () => model }, tracingDisabled: true });
const createAgent = () => new SandboxAgent({
  name: 'Kitchen',
  instructions: 'You take dinner orders.',
  capabilities: [filesystem(), shell(), memory()],
});
const sandbox = { session: await new UnixLocalSandboxClient().create() };
const session = new MemorySession();

const start = Date.now(), at = () => `${((Date.now() - start) / 1000).toFixed(1)} s`;
const requests = [];
async function message(text) {
  const n = requests.length + 1;
  const stream = await runner.run(createAgent(), text, { stream: true, session, sandbox });
  let shown;
  const seen = new Promise((resolve) => (shown = resolve));
  requests.push((async () => {
    for await (const part of stream.toTextStream()) { console.log(at(), `message ${n}: "${part}" is on the screen`); shown(); }
    await stream.completed;
    console.log(at(), `message ${n}: request finished`);
    return true;
  })());
  await seen;
}

for (const text of ["I'm allergic to peanuts.", 'Dinner for two, please.', 'At seven.']) {
  await message(text);
  await wait(pause);
}
const done = await Promise.all(requests.map((r) => Promise.race([r, wait(10_000).then(() => false)])));
console.log(at(), 'finished:', done.join(', '));
const files = (dir) => readdirSync(`${sandbox.session.state.workspaceRootPath}/${dir}`).length;
console.log(`transcripts: ${files('sessions')}, turned into memory: ${files('memories/raw_memories')}`);
process.exit();
