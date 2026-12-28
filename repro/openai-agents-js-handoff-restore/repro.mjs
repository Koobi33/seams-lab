// A run stops right after a handoff, before the new agent has answered. Can it be resumed?
// Each case resumes twice: from the state in memory, and from the same state saved with toString().
import { Agent, run, RunState, setTracingDisabled, Usage } from '@openai/agents';

setTracingDisabled(true);

const handoffCall = { type: 'function_call', id: 'fc_1', callId: 'call_1', name: 'transfer_to_billing', arguments: '{}', status: 'completed' };
const answer = { type: 'message', role: 'assistant', id: 'msg_1', status: 'completed', content: [{ type: 'output_text', text: 'Refunded.' }] };
const response = (output) => ({ usage: new Usage(), responseId: `resp_${output.id}`, output: [output] });

// triage always hands off. billing does what `billingTurn` says on its first turn, then answers.
function agents(billingTurn) {
  const triageModel = { getResponse: async () => response(handoffCall), getStreamedResponse: () => stream(async () => handoffCall) };
  let turn = 0;
  const reply = async (request) => (turn++ === 0 && billingTurn ? billingTurn(request) : answer);
  const billingModel = { getResponse: async (request) => response(await reply(request)), getStreamedResponse: (request) => stream(() => reply(request)) };
  const billing = new Agent({ name: 'billing', model: billingModel });
  return Agent.create({ name: 'triage', model: triageModel, handoffs: [billing] });
}
async function* stream(reply) {
  const { usage, responseId: id, output } = response(await reply());
  yield { type: 'response_done', response: { id, usage, output } };
}

const cases = {
  'user stops the stream while billing is thinking': async () => {
    const controller = new AbortController();
    const triage = agents(({ signal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
      controller.abort();
    }));
    const result = await run(triage, 'Refund my order', { stream: true, signal: controller.signal });
    await result.completed;
    return [triage, result.state];
  },
  'maxTurns is reached': async () => {
    const triage = agents();
    const error = await run(triage, 'Refund my order', { maxTurns: 1 }).catch((e) => e);
    return [triage, error.state];
  },
  'the first billing request fails, streamed run': async () => {
    const triage = agents(async () => { throw new Error('503'); });
    const result = await run(triage, 'Refund my order', { stream: true });
    await result.completed.catch(() => {});
    return [triage, result.state];
  },
};

for (const [name, stop] of Object.entries(cases)) {
  for (const saved of [false, true]) {
    const [triage, state] = await stop();
    let outcome;
    try {
      const resumed = await run(triage, saved ? await RunState.fromString(triage, state.toString()) : state, { maxTurns: 10 });
      outcome = `${resumed.lastAgent.name}: ${resumed.finalOutput}`;
    } catch (error) {
      outcome = `${error.constructor.name}: ${error.message}`;
    }
    console.log(`${name} | ${saved ? 'saved state' : 'in memory'} | ${outcome}`);
  }
}
