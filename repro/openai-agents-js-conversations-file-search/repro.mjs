// An agent that uses file search keeps its chat in OpenAIConversationsSession.
// No API key needed: `fetch` stands in for the API, prints what the session saves,
// and refuses a file_search_call without an id with the error text of the real API.
import OpenAI from 'openai';
import {
  Agent,
  OpenAIConversationsSession,
  OpenAIResponsesModel,
  fileSearchTool,
  run,
  setTracingDisabled,
} from '@openai/agents';

setTracingDisabled(true);

const output = [
  { type: 'file_search_call', id: 'fs_1', status: 'completed', queries: ['returns'], results: null },
  {
    type: 'message',
    id: 'msg_1',
    role: 'assistant',
    status: 'completed',
    content: [{ type: 'output_text', text: 'You can return it within 30 days.', annotations: [] }],
  },
];

const fetch = async (url, init) => {
  const path = new URL(url).pathname;
  const body = JSON.parse(init?.body ?? '{}');
  if (path === '/v1/responses') {
    const usage = { input_tokens: 1, output_tokens: 1, total_tokens: 2 };
    return Response.json({ id: 'resp_1', object: 'response', status: 'completed', output, usage });
  }
  if (path === '/v1/conversations') return Response.json({ id: 'conv_1' });
  if (!body.items) return Response.json({ data: [], has_more: false });
  console.log('session saves:', body.items.find((item) => item.type === 'file_search_call'));
  const bad = body.items.findIndex((item) => item.type === 'file_search_call' && !item.id);
  if (bad < 0) return Response.json({ data: [] });
  const message = `Missing required parameter: 'items[${bad}].id'.`;
  return Response.json({ error: { message, type: 'invalid_request_error' } }, { status: 400 });
};

const client = new OpenAI({ apiKey: 'x', maxRetries: 0, fetch });
const agent = new Agent({
  name: 'Assistant',
  model: new OpenAIResponsesModel(client, 'gpt-5.4'),
  tools: [fileSearchTool(['vs_1'])],
});

try {
  const session = new OpenAIConversationsSession({ client });
  const result = await run(agent, 'Can I return the sofa?', { session });
  console.log('answer:', result.finalOutput);
} catch (error) {
  console.log(`run() throws ${error.constructor.name}: ${error.message}`);
}
