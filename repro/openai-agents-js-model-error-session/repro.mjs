import { Agent, MemorySession, run, setTracingDisabled, tool } from '@openai/agents';
import { assistantMessage, functionCall, modelError, modelResponder, ScriptedModel } from '@openai/agents/testing';
import { z } from 'zod';

setTracingDisabled(true);

let calls = 0;
// Asks for a refund only while it can't see one.
const support = modelResponder(({ request }) =>
  request.input.some((item) => item.type === 'function_call_result')
    ? [assistantMessage('Order 1 is refunded.')]
    : [functionCall('refund', {}, { callId: `call_${++calls}` })],
);

for (const stream of [false, true]) {
  let refunds = 0;
  const refund = tool({
    name: 'refund',
    description: 'Refund order 1.',
    parameters: z.object({}),
    execute: async () => `refund ${++refunds} sent`,
  });
  const model = new ScriptedModel([support, modelError(new Error('503 overloaded')), support, support]);
  const agent = new Agent({ name: 'Support', model, tools: [refund] });
  const session = new MemorySession();
  const send = async (text) => {
    const result = await run(agent, text, { session, stream });
    if (stream) await result.completed;
  };

  await send('Refund order 1.').catch((error) => console.log(error.message));
  console.log({ stream, session: (await session.getItems()).map((item) => item.role ?? item.type) });
  await send('Did it go through?');
  console.log({ refunds });
}
