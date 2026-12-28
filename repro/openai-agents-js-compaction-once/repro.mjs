// A 60-turn chat on OpenAIResponsesCompactionSession: after which turns is the history compacted, and what does each request carry?
// The compact endpoint is a stub. Like the real one it knows only what it is sent (the input or the response chain) and returns the user messages in it plus one compaction item.
import { Agent, MemorySession, OpenAIResponsesCompactionSession, run, setTracingDisabled, Usage } from '@openai/agents';

setTracingDisabled(true);

const questions = (items) => items.filter((item) => item.role === 'user').map(({ content }) => (typeof content === 'string' ? content : content[0].text));

async function chat({ options = {}, newWrapperEachTurn = false, hideHistoryAt } = {}) {
  let turn = 0;
  let lastInput;
  const responses = {};
  const compactions = [];
  const model = {
    async getResponse(request) {
      lastInput = request.input;
      const output = [{ type: 'message', role: 'assistant', id: `msg_${turn}`, status: 'completed', content: [{ type: 'output_text', text: `answer ${turn}` }] }];
      responses[`resp_${turn}`] = [...request.input, ...output];
      return { usage: new Usage(), responseId: `resp_${turn}`, output };
    },
  };
  const client = {
    responses: {
      async compact({ input, previous_response_id }) {
        const kept = questions(input ?? responses[previous_response_id]);
        compactions.push(`${turn} (${kept.length} questions)`);
        return {
          output: [
            ...kept.map((text) => ({ type: 'message', role: 'user', content: [{ type: 'input_text', text }] })),
            { type: 'compaction', id: `cmp_${turn}`, encrypted_content: 'opaque' },
          ],
        };
      },
    },
  };
  const underlyingSession = new MemorySession();
  const wrap = () => new OpenAIResponsesCompactionSession({ client, underlyingSession, ...options });
  let session = wrap();
  const agent = new Agent({ name: 'chat', model });
  for (turn = 1; turn <= 60; turn++) {
    if (newWrapperEachTurn) session = wrap();
    const filter = turn === hideHistoryAt && { callModelInputFilter: ({ modelData }) => ({ ...modelData, input: modelData.input.slice(-1) }) };
    await run(agent, `question ${turn}`, { session, ...filter });
  }
  const stored = questions(await underlyingSession.getItems());
  return `compacted after turns ${compactions.join(', ')}; items in the last request: ${lastInput.length}; questions still stored: ${stored.length}`;
}

console.log('default options:', await chat());
console.log("compactionMode 'input':", await chat({ options: { compactionMode: 'input' } }));
console.log("compactionMode 'previous_response_id':", await chat({ options: { compactionMode: 'previous_response_id' } }));
console.log('replayRetainedUserMessages:', await chat({ options: { replayRetainedUserMessages: true } }));
console.log('replayRetainedUserMessages, new wrapper each turn:', await chat({ options: { replayRetainedUserMessages: true }, newWrapperEachTurn: true }));
console.log('a filter hides the history on turn 20:', await chat({ hideHistoryAt: 20 }));
