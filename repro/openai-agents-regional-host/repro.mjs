// The same agent on api.openai.com and on eu.api.openai.com, see repro.py. Nothing leaves this machine: fetch is replaced.
import { Agent, OpenAIChatCompletionsModel, run, setTracingDisabled, tool } from '@openai/agents';
import OpenAI from 'openai';
import { z } from 'zod';

setTracingDisabled(true);
const weather = tool({ name: 'get_weather', description: 'Weather in a city', parameters: z.object({ city: z.string() }), execute: async () => 'sunny' });
let cut = false;
let sent;
const fetch = async (_, init) => {
  sent = JSON.parse(init.body);
  if ('max_tokens' in sent) {
    const message = "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.";
    return new Response(JSON.stringify({ error: { message, type: 'invalid_request_error', param: 'max_tokens', code: 'unsupported_parameter' } }), { status: 400, headers: { 'content-type': 'application/json' } });
  }
  const chunk = (choices, extra) => `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: sent.model, choices, ...extra })}\n\n`;
  let body = chunk([{ index: 0, delta: { role: 'assistant', content: 'Let me look that up.' }, finish_reason: null }]);
  if (!cut) body += chunk([{ index: 0, delta: {}, finish_reason: 'stop' }]) + chunk([], { usage: { prompt_tokens: 90, completion_tokens: 10, total_tokens: 100 } }) + 'data: [DONE]\n\n';
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
};

for (const host of ['api.openai.com', 'eu.api.openai.com']) {
  const client = new OpenAI({ apiKey: 'x', baseURL: `https://${host}/v1`, fetch });
  const chat = async (modelSettings = {}, model = 'o4-mini', tools = []) => {
    try {
      const result = await run(new Agent({ name: 'a', model: new OpenAIChatCompletionsModel(client, model), modelSettings, tools }), 'Hi', { stream: true });
      for await (const _ of result);
      await result.completed;
      return `finalOutput=${JSON.stringify(result.finalOutput)}`;
    } catch (e) {
      return `${e.name}: ${e.message.slice(0, 140)}`;
    }
  };
  console.log(`\n${host}`);
  console.log('  maxTokens: 256:    ', await chat({ maxTokens: 256 }));
  cut = true;
  console.log('  no finish_reason:  ', await chat());
  cut = false;
  await chat({}, 'gpt-6-sol', [weather]);
  console.log('  gpt-6-sol, a tool: ', `reasoning_effort=${sent.reasoning_effort}`);
}
