// Minimal OpenAI-compatible Chat Completions server for driving agent runtimes without a real model.
// First turn: one tool call to the tool whose name ends with TOOL (default slow_progress) with ARGS; after a tool result: "done".
// Usage: PORT=4700 TOOL=slow_progress ARGS='{"seconds":70}' npx tsx probes/fake-openai-chat.ts
import { createServer } from 'node:http';

const port = Number(process.env.PORT ?? 4700);
const toolSuffix = process.env.TOOL ?? 'slow_progress';
const args = process.env.ARGS ?? '{"seconds":70}';
createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
    console.error(`[model] ${req.method} ${req.url} tools=${(body.tools ?? []).length} msgs=${(body.messages ?? []).length}`);
    if (!req.url?.endsWith('/chat/completions')) {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [{ id: 'fake', object: 'model' }] }));
        return;
    }
    const answered = (body.messages ?? []).some((m: any) => m.role === 'tool');
    const tool = (body.tools ?? []).map((t: any) => t.function?.name).find((n: string) => n?.endsWith(toolSuffix));
    const message = !answered && tool
        ? { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: tool, arguments: args } }] }
        : { role: 'assistant', content: 'done' };
    const finish = message.tool_calls ? 'tool_calls' : 'stop';
    const usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 };
    if (body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const delta = message.tool_calls
            ? { role: 'assistant', tool_calls: [{ index: 0, ...message.tool_calls[0] }] }
            : { role: 'assistant', content: message.content };
        res.write(`data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 0, model: body.model, choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 0, model: body.model, choices: [{ index: 0, delta: {}, finish_reason: finish }], usage })}\n\n`);
        res.end('data: [DONE]\n\n');
    } else {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: 'c', object: 'chat.completion', created: 0, model: body.model, choices: [{ index: 0, message, finish_reason: finish }], usage }));
    }
}).listen(port, '127.0.0.1', () => console.error(`[model] listening on ${port}`));
