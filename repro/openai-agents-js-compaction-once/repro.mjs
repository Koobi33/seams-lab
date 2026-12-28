// A 60-turn chat on OpenAIResponsesCompactionSession: after which turns is the history compacted?
// The compact endpoint is a stub that returns what the real one does: retained user messages, then one compaction item.
import { Agent, MemorySession, OpenAIResponsesCompactionSession, run, setTracingDisabled, Usage } from '@openai/agents';

setTracingDisabled(true);

async function chat({ options = {}, newWrapperEachTurn = false } = {}) {
  let turn = 0;
  let lastInput;
  const users = [];
  const compactedAfterTurn = [];
  const model = {
    async getResponse(request) {
      lastInput = request.input;
      const content = [{ type: 'output_text', text: `answer ${turn}` }];
      return { usage: new Usage(), responseId: `resp_${turn}`, output: [{ type: 'message', role: 'assistant', id: `msg_${turn}`, status: 'completed', content }] };
    },
  };
  const client = {
    responses: {
      async compact() {
        compactedAfterTurn.push(turn);
        const kept = users.map((text) => ({ type: 'message', role: 'user', content: [{ type: 'input_text', text }] }));
        return { output: [...kept, { type: 'compaction', id: `cmp_${turn}`, encrypted_content: 'opaque' }] };
      },
    },
  };
  const underlyingSession = new MemorySession();
  const wrap = () => new OpenAIResponsesCompactionSession({ client, underlyingSession, ...options });
  let session = wrap();
  const agent = new Agent({ name: 'chat', model });
  for (turn = 1; turn <= 60; turn++) {
    if (newWrapperEachTurn) session = wrap();
    users.push(`question ${turn}`);
    await run(agent, `question ${turn}`, { session });
  }
  return `compacted after turns ${compactedAfterTurn.join(', ')}; items in the last request: ${lastInput.length}`;
}

console.log('default options:', await chat());
console.log('replayRetainedUserMessages:', await chat({ options: { replayRetainedUserMessages: true } }));
console.log('replayRetainedUserMessages, new wrapper each turn:', await chat({ options: { replayRetainedUserMessages: true }, newWrapperEachTurn: true }));
