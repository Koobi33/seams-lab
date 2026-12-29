// Two run() calls overlap on one live sandbox session, both agents have memory(). The first run() never returns.
// No API key needed: the model is ScriptedModel.
import { Runner } from '@openai/agents';
import { filesystem, memory, SandboxAgent, shell } from '@openai/agents/sandbox';
import { UnixLocalSandboxClient } from '@openai/agents/sandbox/local';
import { assistantMessage, modelResponder, ScriptedModel } from '@openai/agents/testing';
import { readdirSync } from 'node:fs';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const session = await new UnixLocalSandboxClient().create();

let second, secondAnswered;
const model = new ScriptedModel(
  Array(20).fill(
    modelResponder(async ({ request }) => {
      if (!request.systemInstructions?.includes('Memory Writing Agent: Phase 1')) {
        secondAnswered?.();
        return [assistantMessage('Noted.')];
      }
      // The SDK is turning the first chat into memory. The second message arrives now,
      // and phase 1 ends right after the second run has got its answer.
      if (!second && process.argv[2] !== 'alone') {
        const answered = new Promise((resolve) => (secondAnswered = resolve));
        second = chat('second', "I've moved to 7 Pine Street.");
        await answered;
        await wait(10);
      }
      return [assistantMessage(JSON.stringify({ rollout_slug: 'guest', rollout_summary: 'A fact.', raw_memory: '- a fact' }))];
    }),
  ),
);
const runner = new Runner({ modelProvider: { getModel: () => model }, tracingDisabled: true });

async function chat(label, text) {
  const agent = new SandboxAgent({
    name: 'Kitchen',
    instructions: 'You take dinner orders.',
    capabilities: [filesystem(), shell(), memory()],
  });
  const result = await Promise.race([
    runner.run(agent, text, { sandbox: { session } }).then((r) => r.finalOutput),
    wait(10_000).then(() => 'still running after 10 s'),
  ]);
  console.log(`${label}: ${result}`);
}

await chat('first', "I'm allergic to peanuts.");
await second;
await chat('third', 'I like it spicy.');
const files = (dir) => readdirSync(`${session.state.workspaceRootPath}/${dir}`).length;
console.log(`transcripts: ${files('sessions')}, turned into memory: ${files('memories/raw_memories')}`);
process.exit();
