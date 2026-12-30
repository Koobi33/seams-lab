// Two run() calls overlap on one session, and the answers have a server-side compaction item. One of the two turns is deleted.
// `node repro.mjs one`: only the second answer has it. `node repro.mjs in-turn`: the second run starts after the first one.
// No API key needed: the model is ScriptedModel.
import { Agent, MemorySession, run, setTracingDisabled } from '@openai/agents';
import { assistantMessage, modelResponder, ScriptedModel } from '@openai/agents/testing';

setTracingDisabled(true);
const mode = process.argv[2];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const text = ({ content }) => (typeof content === 'string' ? content : content.map((part) => part.text).join(''));

// Like the Responses API above compact_threshold: the output starts with a compaction item that stands for the input.
const model = new ScriptedModel(
  Array(3).fill(
    modelResponder(async ({ request }) => {
      const seen = request.input.flatMap((item) => (item.type === 'compaction' ? JSON.parse(item.encrypted_content) : [text(item)]));
      console.log('the model sees', seen);
      const compact = mode !== 'one' || seen[0].startsWith('My sister');
      await wait(300);
      return [...(compact ? [{ type: 'compaction', encrypted_content: JSON.stringify(seen) }] : []), assistantMessage('Noted.')];
    }),
  ),
);
const agent = new Agent({
  name: 'Guest house',
  model,
  modelSettings: { contextManagement: [{ type: 'compaction', compactThreshold: 1000 }] },
});
const session = new MemorySession();

const first = run(agent, 'We will arrive after 22:00.', { session });
if (mode === 'in-turn') await first;
await wait(100);
const second = run(agent, 'My sister is allergic to nuts.', { session });
console.log('answers:', (await Promise.all([first, second])).map((result) => result.finalOutput));

console.log('stored:', (await session.getItems()).map((item) => (item.type === 'compaction' ? `compaction of ${item.encrypted_content}` : text(item))));
await run(agent, 'What do you know about us?', { session });
