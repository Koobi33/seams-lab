// The refund tool finishes, then the model API answers 503. The user asks again in the same Session.
import { createServer } from 'node:http';
import OpenAI from 'openai';
import { Agent, MemorySession, OpenAIResponsesModel, run, setTracingDisabled, tool } from '@openai/agents';
import { z } from 'zod';

setTracingDisabled(true);

// Stands in for the Responses API. It asks for a refund until it can see one, and the second request fails.
let requests = 0;
const api = createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  const { input, stream } = JSON.parse(body);
  if (++requests === 2) {
    res.writeHead(503, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ error: { message: 'The server is overloaded.' } }));
  }
  const refunded = input.some((item) => item.type === 'function_call_output');
  const output = refunded
    ? [{ type: 'message', id: 'msg_1', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'Order 1 is refunded.', annotations: [] }] }]
    : [{ type: 'function_call', id: `fc_${requests}`, call_id: `call_${requests}`, name: 'refund', arguments: '{}', status: 'completed' }];
  const response = { id: `resp_${requests}`, object: 'response', status: 'completed', output, usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } };
  res.writeHead(200, { 'content-type': stream ? 'text/event-stream' : 'application/json' });
  res.end(stream ? `event: response.completed\ndata: ${JSON.stringify({ type: 'response.completed', sequence_number: 0, response })}\n\n` : JSON.stringify(response));
}).listen(0);
await new Promise((resolve) => api.once('listening', resolve));
const client = new OpenAI({ apiKey: 'none', baseURL: `http://localhost:${api.address().port}/v1`, maxRetries: 0 });

for (const stream of [false, true]) {
  requests = 0;
  let refunds = 0;
  const refund = tool({ name: 'refund', description: 'Refund order 1.', parameters: z.object({}), execute: async () => `refund ${++refunds} sent` });
  const agent = new Agent({ name: 'support', model: new OpenAIResponsesModel(client, 'gpt-6.2-sol'), tools: [refund] });
  const session = new MemorySession();
  const send = async (text) => {
    const result = await run(agent, text, { session, stream });
    if (stream) await result.completed;
  };

  console.log(stream ? '\nstreamed' : 'not streamed');
  await send('Refund order 1.').catch((error) => console.log(`  ${error.constructor.name}: ${error.message}`));
  console.log('  Session:', (await session.getItems()).map((item) => (item.type === 'message' ? item.role : item.type)));
  await send('Did it go through?');
  console.log('  refunds sent:', refunds);
}
api.close();
