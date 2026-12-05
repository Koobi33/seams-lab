// Scripted Responses API model: calls lab/big_output, then lab/weather, then answers "done".
// Prints what Codex sent back as each tool result.
import { createServer } from 'node:http';

const bytes = Number(process.argv[2] ?? 9_000_000);
const calls = [['big_output', { bytes }], ['weather', { city: 'Oslo' }]];
createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const outputs = (JSON.parse(raw || '{}').input ?? []).filter(i => i.type === 'function_call_output');
    const last = outputs.at(-1);
    if (last) {
        const parts = typeof last.output === 'string' ? [last.output] : last.output.map(p => p.text);
        const text = parts.join('\n').replace(/^Wall time.*\nOutput:\n?/, '').replace(/\s+/g, ' ');
        console.log(`${calls[outputs.length - 1][0]}: ${text.length > 100 ? `${text.slice(0, 20)}... (${text.length} chars)` : text}`);
    }
    const next = calls[outputs.length];
    const item = next
        ? { type: 'function_call', call_id: `call-${outputs.length}`, namespace: 'mcp__lab', name: next[0], arguments: JSON.stringify(next[1]) }
        : { type: 'message', role: 'assistant', id: 'msg', content: [{ type: 'output_text', text: 'done' }] };
    const usage = { input_tokens: 0, input_tokens_details: null, output_tokens: 0, output_tokens_details: null, total_tokens: 0 };
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const e of [
        { type: 'response.created', response: { id: 'r' } },
        { type: 'response.output_item.done', item },
        { type: 'response.completed', response: { id: 'r', usage } }
    ]) res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
    res.end();
}).listen(4731, '127.0.0.1');
