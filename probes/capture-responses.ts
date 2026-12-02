// Capture the exact Responses API request body @ai-sdk/openai (AI SDK v6) sends for a 2-turn chat.
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
import { createOpenAI } from '@ai-sdk/openai';
import { generateText } from 'ai';

const bodies: unknown[] = [];
const srv = createServer((req, res) => {
    let raw = '';
    req.on('data', c => (raw += c));
    req.on('end', () => {
        bodies.push(JSON.parse(raw));
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({
            id: 'resp_1', object: 'response', created_at: 0, status: 'completed', model: 'fake',
            output: [{ type: 'message', id: 'msg_1', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'ok', annotations: [] }] }],
            usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 }
        }));
    });
}).listen(0, '127.0.0.1');
await new Promise(r => srv.once('listening', r));
const { port } = srv.address() as { port: number };

const openai = createOpenAI({ apiKey: 'unused', baseURL: `http://127.0.0.1:${port}/v1` });
await generateText({
    model: openai.responses('gpt-test'),
    messages: [
        { role: 'user', content: 'What is the capital of France?' },
        { role: 'assistant', content: 'The capital of France is Paris.' },
        { role: 'user', content: 'And its population?' }
    ]
});
srv.close();
writeFileSync('probes/responses-request.json', JSON.stringify(bodies[0], null, 2));
console.log(JSON.stringify((bodies[0] as { input: unknown }).input, null, 2));
