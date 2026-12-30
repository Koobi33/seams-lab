// A user presses Stop after a tool has finished, before the first event of the model's next response arrives.
import { createServer } from 'node:http';
import OpenAI from 'openai';
import { Agent, MemorySession, OpenAIResponsesModel, run, setTracingDisabled, tool } from '@openai/agents';
import { z } from 'zod';

setTracingDisabled(true);
const stop = new AbortController();
const events = (output) =>
  [
    { type: 'response.created', response: { id: 'resp_1', object: 'response', status: 'in_progress', output: [] } },
    { type: 'response.completed', response: { id: 'resp_1', object: 'response', status: 'completed', output, usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } },
  ]
    .map((event, sequence_number) => `event: ${event.type}\ndata: ${JSON.stringify({ ...event, sequence_number })}\n\n`)
    .join('');

// Stands in for the Responses API: the first request gets a tool call, the second one gets no answer yet.
let requests = 0;
const api = createServer((req, res) => {
  if (++requests > 1) return void setTimeout(() => stop.abort(), 100);
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  res.end(events([{ type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'restart_checkout', arguments: '{}', status: 'completed' }]));
}).listen(0);
await new Promise((resolve) => api.once('listening', resolve));

const client = new OpenAI({ apiKey: 'none', baseURL: `http://localhost:${api.address().port}/v1`, maxRetries: 0 });
const restart = tool({ name: 'restart_checkout', description: 'Restart the checkout service.', parameters: z.object({}), execute: async () => console.log('restarted') });
const agent = new Agent({ name: 'on-call', model: new OpenAIResponsesModel(client, 'gpt-6.2-sol'), tools: [restart] });
const session = new MemorySession();

const result = await run(agent, 'Checkout is down. Restart it.', { session, stream: true, signal: stop.signal });
await result.completed.then(
  () => console.log('completed'),
  (error) => console.log(`completed rejects with ${error.constructor.name}, name "${error.name}": ${error.message}`),
);
console.log('Session:', (await session.getItems()).map((item) => item.type ?? item.role));
process.exit();
