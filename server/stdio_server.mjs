// stdiotransport scenario: a stdio MCP server written by hand (no SDK), so each stdio rule can be bent on purpose.
// Usage: node server/stdio_server.mjs <case> <event log>. Cases (basic/transports stdio, lifecycle shutdown, 2025-11-25):
// a: non-JSON lines on stdout at start and before every message; b: CRLF line endings; c: tool big answers 2 MiB on one
// line; d: tool flood writes 10 MB to stderr (waiting for each write) before it answers; e: tool closeout closes stdout and
// keeps running; f: ignores stdin EOF (exits on SIGTERM); f2: ignores stdin EOF and SIGTERM; g: tool die exits with code 3
// mid-call. Every case has all tools; events go to the log as JSON lines with the server pid.
import { appendFileSync, closeSync, openSync } from 'node:fs';

const [mode = 'plain', LOG] = process.argv.slice(2);
const event = e => LOG && appendFileSync(LOG, JSON.stringify({ t: Date.now(), pid: process.pid, ...e }) + '\n');
const VERSIONS = ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'];
const BIG = 2 * 1024 * 1024;
const schema = (props = {}) => ({ type: 'object', properties: props });
const TOOLS = [
    { name: 'echo', description: 'Echo the text back.', inputSchema: schema({ text: { type: 'string' } }) },
    { name: 'big', description: 'Answers with 2 MiB of text.', inputSchema: schema() },
    { name: 'flood', description: 'Writes 10 MB to stderr, then answers.', inputSchema: schema() },
    { name: 'closeout', description: 'Closes stdout and keeps running.', inputSchema: schema() },
    { name: 'die', description: 'Exits with code 3 without answering.', inputSchema: schema() }
];
const text = (id, t) => ({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: t }] } });

let outClosed = false;
const out = msg => {
    if (outClosed) return;
    if (mode === 'a') process.stdout.write(`[lab] handling ${msg.id ?? 'notification'} (plain text, not JSON)\n`);
    process.stdout.write(JSON.stringify(msg) + (mode === 'b' ? '\r\n' : '\n'));
};
const writeErr = chunk => new Promise(resolve => process.stderr.write(chunk, resolve));

async function handle(msg) {
    const { id, method, params } = msg;
    event({ recv: method ?? 'response', id: id ?? null, tool: params?.name ?? null });
    if (id === undefined || !method) return; // notifications and responses
    if (method === 'initialize') {
        const asked = params?.protocolVersion;
        const protocolVersion = VERSIONS.includes(asked) ? asked : VERSIONS.at(-1);
        return out({ jsonrpc: '2.0', id, result: { protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'seams-stdio', version: '1.0.0' } } });
    }
    if (method === 'ping') return out({ jsonrpc: '2.0', id, result: {} });
    if (method === 'tools/list') return out({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    if (method !== 'tools/call') return out({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } });
    const tool = params?.name;
    if (tool === 'echo') return out(text(id, `echo:${params?.arguments?.text ?? ''}`));
    if (tool === 'big') return out(text(id, 'x'.repeat(BIG - 10) + 'END-OF-BIG'));
    if (tool === 'flood') {
        const t0 = Date.now();
        const chunk = Buffer.alloc(64 * 1024, 'stderr flood line, ignore me\n');
        for (let i = 1; i <= 160; i++) {
            await writeErr(chunk);
            if (i % 16 === 0) event({ note: 'flood', mb: (i * 64) / 1024 });
        }
        event({ note: 'flood done', ms: Date.now() - t0 });
        return out(text(id, 'flood: done'));
    }
    if (tool === 'closeout') {
        event({ note: 'closing stdout' });
        outClosed = true;
        // Node keeps fd 1 open on stdout.destroy(); close it for real and park /dev/null on fd 1.
        closeSync(1);
        openSync('/dev/null', 'w');
        return;
    }
    if (tool === 'die') {
        process.stderr.write('fatal: simulated crash, exiting with code 3\n');
        event({ note: 'exit 3' });
        process.exit(3);
    }
    return out({ jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown tool: ${tool}` } });
}

event({ note: 'start', mode });
if (mode === 'a') process.stdout.write('seams-stdio starting up (plain text, not JSON)\n');
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => {
    buf += d;
    for (let i; (i = buf.indexOf('\n')) >= 0; ) {
        const line = buf.slice(0, i).replace(/\r$/, '');
        buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        let msg;
        try {
            msg = JSON.parse(line);
        } catch {
            event({ note: 'bad line from client', line: line.slice(0, 200) });
            continue;
        }
        for (const m of Array.isArray(msg) ? msg : [msg]) handle(m);
    }
});
process.stdin.on('end', () => {
    event({ note: 'stdin eof' });
    if (mode !== 'f' && mode !== 'f2') process.exit(0);
});
for (const sig of ['SIGTERM', 'SIGINT'])
    process.on(sig, () => {
        event({ note: sig });
        if (mode !== 'f2') process.exit(0);
    });
// e, f, f2 keep running on their own; a client has to end them.
if (['e', 'f', 'f2'].includes(mode)) setInterval(() => {}, 1000);
process.stdout.on('error', e => event({ note: 'stdout error', error: String(e) }));
