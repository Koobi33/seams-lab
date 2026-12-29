// A support agent refunds two orders, and each refund waits for an approval. The database behind the Session
// fails once, at the first pause or at the second one. What does the Session hold when the run has finished?
import { Agent, MemorySession, run, RunState, setTracingDisabled, tool, Usage } from '@openai/agents';
import { z } from 'zod';
setTracingDisabled(true);

class FlakySession extends MemorySession {
  writes = 0;
  constructor(failingWrite, commits) {
    super();
    Object.assign(this, { failingWrite, commits });
  }
  async addItems(items) {
    const fails = ++this.writes === this.failingWrite;
    if (!fails || this.commits) await super.addItems(items);
    if (fails) throw new Error('db timeout');
  }
}

// Knows only its input: refunds the next order that has no result yet, then answers.
const model = {
  async *getStreamedResponse({ input }) {
    const next = input.filter((item) => item.type === 'function_call_result').length + 1;
    const output = next <= 2
      ? [{ type: 'function_call', id: `fc_${next}`, callId: `call_${next}`, name: 'refund', arguments: JSON.stringify({ order: next }), status: 'completed' }]
      : [{ type: 'message', role: 'assistant', id: 'msg_1', status: 'completed', content: [{ type: 'output_text', text: 'Both are refunded.' }] }];
    yield { type: 'response_done', response: { id: `resp_${next}`, usage: new Usage(), output } };
  },
};

// Writes: 1 = the first pause, 2 = the result of the first refund, 3 = the second pause.
for (const [name, failingWrite, commits] of [
  ['no failure', 0],
  ['the write at the first pause fails', 1],
  ['the write at the first pause is committed, then fails', 1, true],
  ['the write at the second pause fails', 3],
]) {
  for (const serialized of [false, true]) {
    const refunds = [];
    const refund = tool({
      name: 'refund',
      description: 'Refund one order.',
      parameters: z.object({ order: z.number() }),
      needsApproval: true,
      execute: async ({ order }) => (refunds.push(order), 'refunded'),
    });
    const agent = new Agent({ name: 'support', model, tools: [refund] });
    const session = new FlakySession(failingWrite, commits);
    const errors = [];

    let input = 'Refund orders 1 and 2, both arrived broken.';
    for (;;) {
      const stream = await run(agent, input, { session, stream: true });
      await stream.completed.catch((error) => errors.push(error.message));
      let state = stream.state;
      if (serialized) state = await RunState.fromString(agent, state.toString());
      if (!state.getInterruptions().length) break;
      for (const item of state.getInterruptions()) state.approve(item);
      input = state;
    }

    const items = (await session.getItems()).map((item) => item.role ?? item.type);
    console.log(`${name}, ${serialized ? 'RunState.fromString' : 'state in memory'}\n  errors: ${errors.join(', ') || 'none'}; refunds: ${refunds.join(', ')}\n  Session: ${items.join(', ')}${items.includes('user') ? '' : '   <- the user message is missing'}`);
  }
}
