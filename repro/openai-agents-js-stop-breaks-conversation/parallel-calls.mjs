// The user presses Stop when the first of three parallel calls has just been added.
// The server finishes the response anyway and adds it to the conversation, as the live API did in pydantic/pydantic-ai#15816.
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { Agent, OpenAIProvider, Runner, setTracingDisabled, tool } from '@openai/agents';
import { z } from 'zod';

setTracingDisabled(true);

// Stands in for POST /v1/responses: a response joins its conversation once it completes, and every call wants an output.
const kept = {};
let n = 0;
const server = createServer(async (req, res) => {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw);
  const items = [...(kept[body.conversation] ?? []), ...body.input];
  const answered = items.filter((i) => i.type === 'function_call_output').map((i) => i.call_id);
  const open = items.find((i) => i.type === 'function_call' && !answered.includes(i.call_id));
  if (open) {
    res.writeHead(400, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ error: { type: 'invalid_request_error', message: `No tool output found for function call ${open.call_id}.` } }));
  }
  const output = JSON.stringify(items.at(-1)).includes('Book three rooms.')
    ? [1, 2, 3].map((room) => ({ type: 'function_call', id: `fc_${++n}`, call_id: `call_${n}`, name: 'book_room', status: 'completed', arguments: `{"room":${room}}` }))
    : [{ type: 'message', id: `msg_${++n}`, role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'Hello from the model.', annotations: [] }] }];
  const response = { id: `resp_${n}`, object: 'response', created_at: 1, model: body.model, status: 'completed', output, tools: [] };
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const send = (type, event) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...event })}\n\n`);
  send('response.created', { response: { ...response, status: 'in_progress', output: [] } });
  for (const [output_index, item] of output.entries()) {
    send('response.output_item.added', { output_index, item: { ...item, status: 'in_progress' } });
    await sleep(100); // the user presses Stop here
    send('response.output_item.done', { output_index, item });
  }
  kept[body.conversation] = [...items, ...output];
  send('response.completed', { response });
  res.end();
});
await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
const runner = new Runner({ modelProvider: new OpenAIProvider({ apiKey: 'not-used', baseURL: `http://127.0.0.1:${server.address().port}/v1` }) });

async function chat(title, pressStop) {
  const stop = new AbortController();
  const bookRoom = tool({ name: 'book_room', description: 'Books a room', parameters: z.object({ room: z.number() }), execute: async () => 'booked' });
  const agent = new Agent({ name: 'hotel', tools: [bookRoom] });
  const run = async (input, options) => {
    const stream = await runner.run(agent, input, { stream: true, conversationId: title, ...options });
    for await (const event of stream) {
      if (pressStop && event.data?.event?.type === 'response.output_item.added') stop.abort();
    }
    await stream.completed;
    return stream;
  };
  const said = (promise) => promise.then((stream) => stream.finalOutput, (error) => error.message);
  const first = await run('Book three rooms.', { signal: stop.signal });
  await sleep(1000);
  console.log(`${title}\n  first run, cancelled: ${first.cancelled}`);
  console.log(`  the conversation holds: ${kept[title].map((i) => (i.call_id ? `${i.type} ${i.call_id}` : i.role)).join(', ')}`);
  console.log(`  run(agent, stream.state): ${await said(run(first.state))}`);
  console.log(`  the next message: ${await said(run('Hello?'))}`);
}

await chat('stop after the first call was added', true);
await chat('no stop', false);
server.close();
