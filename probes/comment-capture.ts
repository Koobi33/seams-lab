import { createServer } from 'node:http';
import { createOpenAI } from '@ai-sdk/openai';
import { generateText } from 'ai';

const srv = createServer((req, res) => {
  let raw = '';
  req.on('data', c => (raw += c));
  req.on('end', () => {
    console.log(JSON.stringify(JSON.parse(raw).input));
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({
      id: 'resp_1', object: 'response', created_at: 0, status: 'completed', model: 'stub',
      output: [{ type: 'message', id: 'msg_1', role: 'assistant', status: 'completed',
                 content: [{ type: 'output_text', text: 'ok', annotations: [] }] }],
      usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
    }));
  });
}).listen(4010, '127.0.0.1');

const openai = createOpenAI({ apiKey: 'unused', baseURL: 'http://127.0.0.1:4010/v1' });
await generateText({
  model: openai.responses('gpt-test'),
  messages: [
    { role: 'user', content: 'What is the capital of France?' },
    { role: 'assistant', content: 'The capital of France is Paris.' },
    { role: 'user', content: 'And its population?' },
  ],
});
srv.close();
