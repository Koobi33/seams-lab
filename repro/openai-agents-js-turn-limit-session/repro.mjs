// A support agent refunds one order per turn and reaches the default limit of 10 turns.
// What does the Session remember, and what happens when the user writes "Continue"?
import { Agent, MemorySession, run, RunState, setTracingDisabled, tool, Usage } from '@openai/agents';
import { z } from 'zod';
setTracingDisabled(true);

const orders = Array.from({ length: 12 }, (_, i) => `order-${i + 1}`);
const names = (items) => items.map((item) => item.role ?? item.type);
const count = (items) => {
  const list = names(items), results = list.filter((name) => name === 'function_call_result').length;
  return list.length ? `${list.filter((name) => name === 'user').length} user message(s), ${results} refund result(s)` : 'empty';
};

for (const stream of [false, true]) {
  for (const next of ['new message', 'resume error.state', 'resume saved state']) {
    const refunds = [];
    // The stub model refunds the first order that has no result in its input, one per turn.
    const answer = (input) => {
      const history = typeof input === 'string' ? [{ role: 'user', content: input }] : input;
      const seen = JSON.stringify(history.filter((item) => item.type === 'function_call_result'));
      const order = orders.find((id) => !seen.includes(`"${id} refunded"`));
      const id = `${refunds.length + 1}`;
      return order
        ? [{ type: 'function_call', id: `fc_${id}`, callId: `call_${id}`, name: 'refund', arguments: JSON.stringify({ order }), status: 'completed' }]
        : [{ type: 'message', role: 'assistant', id: `msg_${id}`, status: 'completed', content: [{ type: 'output_text', text: 'All refunded.' }] }];
    };
    const model = {
      async getResponse({ input }) {
        return { usage: new Usage(), responseId: 'resp', output: answer(input) };
      },
      async *getStreamedResponse({ input }) {
        yield { type: 'response_done', response: { id: 'resp', usage: new Usage(), output: answer(input) } };
      },
    };
    const refund = tool({
      name: 'refund',
      description: 'Refund one order.',
      parameters: z.object({ order: z.string() }),
      execute: async ({ order }) => (refunds.push(order), `${order} refunded`),
    });
    const agent = new Agent({ name: 'support', model, tools: [refund] });
    const session = new MemorySession();
    const send = async (input, maxTurns) => {
      const result = await run(agent, input, { session, stream, maxTurns });
      if (stream) await result.completed;
    };

    console.log(`\n${stream ? 'streamed' : 'not streamed'}, then ${next}`);
    let state;
    await send('Refund the 12 orders of batch 7.').catch((error) => {
      state = error.state;
      console.log(`  ${error.message}, refunds sent: ${refunds.length}`);
    });
    console.log(`  Session: ${count(await session.getItems())}`);
    try {
      if (next === 'new message') await send('Continue.');
      // A resumed state keeps its turn count, so it needs a higher limit.
      if (next === 'resume error.state') await send(state, 20);
      if (next === 'resume saved state') await send(await RunState.fromString(agent, state.toString()), 20);
    } catch (error) {
      console.log(`  ${error.name}: ${error.message}`);
    }
    const twice = refunds.filter((order, i) => refunds.indexOf(order) !== i).length;
    console.log(`  in the end: refunds sent ${refunds.length}, of them repeated ${twice}; Session: ${count(await session.getItems())}`);
  }
}
