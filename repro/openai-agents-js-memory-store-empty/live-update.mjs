// The agent edits its own memory during a chat (liveUpdate, on by default). The store keeps the old version, so the next sandbox does too.
// No API key needed: the model is a ScriptedModel. Needs macOS or Linux for UnixLocalSandboxClient.
import { Runner } from '@openai/agents';
import { filesystem, InMemoryMemoryStore, Manifest, memory, SandboxAgent, shell } from '@openai/agents/sandbox';
import { UnixLocalSandboxClient } from '@openai/agents/sandbox/local';
import { assistantMessage, functionCall, modelResponder, ScriptedModel } from '@openai/agents/testing';
import { readFileSync } from 'node:fs';

const files = ['memories/MEMORY.md', 'memories/memory_summary.md'];
const store = new InMemoryMemoryStore();
for (const file of files) await store.write(file, new TextEncoder().encode('The guest is Marina.\n'));

const edit = { cmd: 'echo "Allergic to peanuts." | tee -a memories/MEMORY.md >> memories/memory_summary.md' };
const secondChat = modelResponder(({ request }) => {
  console.log('  the edit is in the prompt:', request.systemInstructions.includes('Allergic to peanuts'));
  return [assistantMessage('Noted.')];
});
const agent = new SandboxAgent({
  name: 'Kitchen',
  model: new ScriptedModel([[functionCall('exec_command', edit, { callId: 'call_1' })], [assistantMessage('Noted.')], secondChat]),
  capabilities: [filesystem(), shell(), memory({ store, generate: false })],
});

const runner = new Runner({ tracingDisabled: true });
for (const message of ['I am allergic to peanuts.', 'What should I avoid?']) {
  console.log(`\nnew sandbox, "${message}"`);
  const sandbox = await new UnixLocalSandboxClient().create({ manifest: new Manifest() });
  await runner.run(agent, message, { sandbox: { session: sandbox } });
  for (const file of files) {
    const inSandbox = readFileSync(`${sandbox.state.workspaceRootPath}/${file}`);
    console.log(`  ${file}: sandbox ${inSandbox.length} bytes, store ${(await store.read(file)).length} bytes`);
  }
  await sandbox.close();
}
