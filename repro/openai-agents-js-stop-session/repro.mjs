// An on-call assistant restarts a service. The user presses Stop while it writes the answer.
// 1. Does the next message in the same Session know about the restart?
// 2. Can the stopped run be resumed, from memory and after toString()?
import { Agent, MemorySession, run, RunState, setTracingDisabled, tool, Usage } from '@openai/agents';
import { z } from 'zod';

setTracingDisabled(true);

const call = { type: 'function_call', id: 'fc_1', callId: 'call_1', name: 'restart_checkout', arguments: '{}', status: 'completed' };
const answer = { type: 'message', role: 'assistant', id: 'msg_1', status: 'completed', content: [{ type: 'output_text', text: 'Restarted.' }] };
const names = (items) => items.map((item) => item.role ?? item.type).join(', ');

async function stopWhileAnswering() {
  const stop = new AbortController();
  const session = new MemorySession();
  const requests = [];
  const model = {
    async *getStreamedResponse({ input, signal }) {
      requests.push(input);
      if (requests.length === 2) {
        stop.abort();
        signal.throwIfAborted();
      }
      yield { type: 'response_done', response: { id: 'resp_1', usage: new Usage(), output: [requests.length === 1 ? call : answer] } };
    },
  };
  const restart = tool({ name: 'restart_checkout', description: 'Restart the checkout service.', parameters: z.object({}), execute: async () => 'restarted' });
  const agent = new Agent({ name: 'on-call', model, tools: [restart] });
  const send = async (input, signal) => {
    const result = await run(agent, input, { session, stream: true, signal });
    await result.completed;
    return result.state;
  };
  const state = await send('Checkout is down. Restart it.', stop.signal);
  return { agent, session, requests, send, state };
}

let chat = await stopWhileAnswering();
console.log('Session after Stop:      ', names(await chat.session.getItems()));
await chat.send('What did you do?');
console.log('next model input:        ', names(chat.requests.at(-1)));

chat = await stopWhileAnswering();
await chat.send(chat.state);
console.log('resumed from memory:     ', names(await chat.session.getItems()));

chat = await stopWhileAnswering();
try {
  await chat.send(await RunState.fromString(chat.agent, chat.state.toString()));
  console.log('resumed from saved state:', names(await chat.session.getItems()));
} catch (error) {
  console.log('resumed from saved state:', error.message);
}
