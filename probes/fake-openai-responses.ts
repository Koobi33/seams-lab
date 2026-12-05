// Minimal OpenAI Responses API server (SSE) for driving Codex without a real model.
// Calls MCP tool TOOL on server SERVER (namespace mcp__SERVER) with ARGS, one call per turn, then answers "done".
// CALLS='[["fail",{"mode":"exit"}],["weather",{"city":"a"}]]' gives a sequence of calls instead.
// PAUSE_MS waits before answering each turn after the first tool result (time to restart a server between calls).
// Usage: PORT=4710 SERVER=lab TOOL=slow_task ARGS='{"seconds":5}' npx tsx probes/fake-openai-responses.ts
import { createServer } from 'node:http';

const port = Number(process.env.PORT ?? 4710);
const server = process.env.SERVER ?? 'lab';
const tool = process.env.TOOL ?? 'slow_task';
const args = process.env.ARGS ?? '{"seconds":5}';
const calls: [string, unknown][] = process.env.CALLS ? JSON.parse(process.env.CALLS) : [[tool, JSON.parse(args)]];
let n = 0;
createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
    if (!req.url?.endsWith('/responses')) {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [{ id: 'fake', object: 'model' }], models: [] }));
        return;
    }
    const outputs = (body.input ?? []).filter((i: any) => i.type === 'function_call_output');
    console.error(`[model] POST ${req.url} tools=${(body.tools ?? []).length} outputs=${outputs.length}`);
    for (const o of outputs) console.error(`[model] tool output: ${JSON.stringify(o.output).slice(0, 300)}`);
    if (outputs.length && process.env.PAUSE_MS) await new Promise(r => setTimeout(r, Number(process.env.PAUSE_MS)));
    const id = `resp-${++n}`;
    const next = calls[outputs.length];
    const item = !next
        ? { type: 'message', role: 'assistant', id: `msg-${n}`, content: [{ type: 'output_text', text: 'done' }] }
        : { type: 'function_call', call_id: `call-${n}`, namespace: `mcp__${server}`, name: next[0], arguments: JSON.stringify(next[1]) };
    const events = [
        { type: 'response.created', response: { id } },
        { type: 'response.output_item.done', item },
        { type: 'response.completed', response: { id, usage: { input_tokens: 0, input_tokens_details: null, output_tokens: 0, output_tokens_details: null, total_tokens: 0 } } }
    ];
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const e of events) res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
    res.end();
}).listen(port, () => console.error(`[model] listening on ${port}`));
