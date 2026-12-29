// The user writes again while a tool call waits for approval. Then the call is approved, and the chat goes on.
import { Agent, MemorySession, OpenAIChatCompletionsModel, Runner, setTracingDisabled, tool } from '@openai/agents';
import OpenAI from 'openai';
import { z } from 'zod';

setTracingDisabled(true);

// Stands in for the Chat Completions API: prints what it gets and applies the API's rule for tool messages.
let n = 0;
const fetch = async (url, init) => {
  const { messages } = JSON.parse(init.body);
  for (const m of messages) console.log('     ', m.role === 'tool' ? `tool ${m.tool_call_id}: ${m.content}` : m.tool_calls ? `assistant calls ${m.tool_calls[0].id}` : `${m.role}: ${typeof m.content === 'string' ? m.content : m.content[0].text}`);
  const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const open = messages.find((m, i) => m.tool_calls && messages[i + 1]?.tool_call_id !== m.tool_calls[0].id);
  if (open) return reply(400, { error: { message: `An assistant message with 'tool_calls' must be followed by tool messages responding to each 'tool_call_id': ${open.tool_calls[0].id}` } });
  n += 1;
  const message = messages.length === 1
    ? { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'order_translation', arguments: '{"file":"contract.pdf"}' } }] }
    : { role: 'assistant', content: `answer ${n}` };
  return reply(200, { id: `r${n}`, object: 'chat.completion', created: 1, model: 'stub', choices: [{ index: 0, finish_reason: message.tool_calls ? 'tool_calls' : 'stop', message }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
};

const order = tool({
  name: 'order_translation',
  description: 'Orders a translation',
  parameters: z.object({ file: z.string() }),
  needsApproval: true,
  execute: async () => 'order 1',
});
const model = new OpenAIChatCompletionsModel(new OpenAI({ apiKey: 'not-used', fetch, maxRetries: 0 }), 'stub');
const agent = new Agent({ name: 'office', model, tools: [order] });
const runner = new Runner();
const session = new MemorySession();

async function run(title, input) {
  console.log(`\n${title}`);
  try {
    const result = await runner.run(agent, input, { session });
    console.log('  ->', result.interruptions.length ? 'waits for approval' : result.finalOutput);
    return result;
  } catch (error) {
    console.log('  -> ERROR', error.message);
  }
}

const first = await run('1. The user asks', 'Translate contract.pdf');
await run('2. The user writes again, the call still waits', 'What are your opening hours?');
first.state.approve(first.interruptions[0]);
await run('3. The call is approved', first.state);
await run('4. The user goes on', 'Thanks! When is it ready?');
await run('5. And again', 'Hello?');
