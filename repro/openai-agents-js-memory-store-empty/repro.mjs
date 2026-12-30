// memory({ store }): the consolidated memory never reaches the store, so the next sandbox starts without it.
// `node repro.mjs copy` also copies the files to the store by hand after each chat, then the second chat has the memory.
// No API key needed: all three models are ScriptedModel. Needs macOS or Linux for UnixLocalSandboxClient.
import { Runner } from '@openai/agents';
import { filesystem, InMemoryMemoryStore, Manifest, memory, SandboxAgent, shell } from '@openai/agents/sandbox';
import { UnixLocalSandboxClient } from '@openai/agents/sandbox/local';
import { assistantMessage, functionCall, modelResponder, ScriptedModel } from '@openai/agents/testing';
import { readFileSync } from 'node:fs';

const copy = process.argv[2] === 'copy';
const chat = modelResponder(({ request }) => {
  console.log('  memory in the prompt:', request.systemInstructions.includes('allergic to peanuts'));
  return [assistantMessage('Noted.')];
});
// Phase one extracts a note from the chat, phase two writes the two final files with the shell tool.
const note = { rollout_slug: 'guest', rollout_summary: 'allergic to peanuts', raw_memory: '- allergic to peanuts' };
const consolidate = { cmd: 'echo "The guest is allergic to peanuts." | tee memories/MEMORY.md > memories/memory_summary.md' };

const store = new InMemoryMemoryStore();
const agent = new SandboxAgent({
  name: 'Kitchen',
  model: new ScriptedModel([chat, chat]),
  capabilities: [
    filesystem(),
    shell(),
    memory({
      store,
      generate: {
        phaseOneModel: new ScriptedModel(Array(2).fill([assistantMessage(JSON.stringify(note))])),
        phaseTwoModel: new ScriptedModel(Array(2).fill([[functionCall('exec_command', consolidate, { callId: 'call_1' })], [assistantMessage('Done.')]]).flat()),
      },
    }),
  ],
});

const runner = new Runner({ tracingDisabled: true });
for (const message of ['I am allergic to peanuts.', 'What should I avoid?']) {
  console.log(`\nnew sandbox, "${message}"`);
  const sandbox = await new UnixLocalSandboxClient().create({ manifest: new Manifest() });
  await runner.run(agent, message, { sandbox: { session: sandbox } });
  for (const file of ['raw_memories.md', 'MEMORY.md', 'memory_summary.md'].map((name) => `memories/${name}`)) {
    const inSandbox = readFileSync(`${sandbox.state.workspaceRootPath}/${file}`);
    console.log(`  ${file}: sandbox ${inSandbox.length} bytes, store ${(await store.read(file)).length} bytes`);
    if (copy) await store.write(file, inSandbox);
  }
  await sandbox.close();
}
