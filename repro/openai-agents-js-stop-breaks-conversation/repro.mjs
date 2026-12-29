// The user presses Stop while a tool call is open, then writes again in the same OpenAI conversation.
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { Agent, OpenAIProvider, Runner, setTracingDisabled, tool } from '@openai/agents';
import { z } from 'zod';

setTracingDisabled(true);

// Stands in for POST /v1/responses: keeps the items of a conversation (or of a response chain) and wants an output for every call.
const kept = {};
let n = 0;
let late = 0; // delay before the last event of a stream
const server = createServer(async (req, res) => {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw);
  const items = [...(kept[body.conversation ?? body.previous_response_id] ?? []), ...(typeof body.input === 'string' ? [{ role: 'user', content: body.input }] : body.input)];
  const answered = items.filter((i) => i.type === 'function_call_output').map((i) => i.call_id);
  const open = items.find((i) => i.type === 'function_call' && !answered.includes(i.call_id));
  if (open) {
    res.writeHead(400, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ error: { type: 'invalid_request_error', message: `No tool output found for function call ${open.call_id}.` } }));
  }
  const id = ++n;
  const item = JSON.stringify(items.at(-1)).includes('Book me a room.')
    ? { type: 'function_call', id: `fc_${id}`, call_id: `call_${id}`, name: 'book_room', status: 'completed', arguments: '{}' }
    : { type: 'message', id: `msg_${id}`, role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'You have booking 501.', annotations: [] }] };
  const response = { id: `resp_${id}`, object: 'response', created_at: 1, model: body.model, status: 'completed', output: [item], tools: [] };
  kept[body.conversation] = kept[response.id] = [...items, item];
  if (!body.stream) {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify(response));
  }
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const send = (event) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  send({ type: 'response.created', sequence_number: 0, response: { ...response, status: 'in_progress', output: [] } });
  send({ type: 'response.output_item.done', sequence_number: 1, output_index: 0, item });
  await sleep(late);
  send({ type: 'response.completed', sequence_number: 2, response });
  res.end();
});
await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
const runner = new Runner({ modelProvider: new OpenAIProvider({ apiKey: 'not-used', baseURL: `http://127.0.0.1:${server.address().port}/v1` }) });

async function chat(title, { stream = true, stopDuring, chain = false }) {
  const stop = new AbortController();
  const bookRoom = tool({
    name: 'book_room',
    description: 'Books a room',
    parameters: z.object({}),
    execute: async () => {
      if (stopDuring === 'tool') stop.abort();
      return 'booking 501';
    },
  });
  const agent = new Agent({ name: 'hotel', tools: [bookRoom] });
  const run = async (input, options) => {
    const result = await runner.run(agent, input, { stream, ...options });
    if (!stream) return result;
    for await (const event of result) {
      if (stopDuring === 'model' && event.data?.event?.type === 'response.output_item.done') stop.abort();
    }
    await result.completed;
    return result;
  };
  late = stopDuring === 'model' ? 300 : 0;
  const first = await run('Book me a room.', { signal: stop.signal, ...(!chain && { conversationId: title }) }).catch((error) => error);
  late = 0;
  const next = chain ? { previousResponseId: first.lastResponseId } : { conversationId: title };
  const answer = await run('What have I booked?', next).then((r) => r.finalOutput, (error) => error.message);
  console.log(`${title}\n  items of the first run: ${first.newItems?.map((i) => i.type).join(', ') ?? first.name}\n  next message: ${answer}`);
}

await chat('stop while the tool runs', { stopDuring: 'tool' });
await chat('stop while the tool runs, previousResponseId', { stopDuring: 'tool', chain: true });
await chat('stop while the tool runs, without streaming', { stopDuring: 'tool', stream: false });
await chat('stop while the model streams the call (#1190)', { stopDuring: 'model' });
await chat('no stop', {});
server.close();
