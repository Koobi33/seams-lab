// Minimal stdio MCP server, no SDK. Usage: node server.mjs <event log> [stubborn]
// Tool `closeout` closes stdout without answering and keeps running.
// With `stubborn` the server also ignores stdin EOF and SIGTERM (only SIGKILL ends it).
// Every event (start, stdin eof, SIGTERM) goes to the log with a timestamp.
import { appendFileSync, closeSync, openSync } from 'node:fs';

const [LOG, mode] = process.argv.slice(2);
const event = note => appendFileSync(LOG, JSON.stringify({ t: Date.now(), pid: process.pid, note }) + '\n');
const out = msg => process.stdout.write(JSON.stringify(msg) + '\n');
event('start');
let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => {
    buf += d;
    for (let i; (i = buf.indexOf('\n')) >= 0; ) {
        const { id, method, params } = JSON.parse(buf.slice(0, i));
        buf = buf.slice(i + 1);
        if (id === undefined) continue;
        if (method === 'initialize')
            out({ jsonrpc: '2.0', id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'closeout', version: '1.0.0' } } });
        else if (method === 'tools/list')
            out({ jsonrpc: '2.0', id, result: { tools: [{ name: 'closeout', inputSchema: { type: 'object' } }] } });
        else if (method === 'tools/call') {
            // Close fd 1 for real (stdout.destroy() keeps it open) and park /dev/null on it.
            closeSync(1);
            openSync('/dev/null', 'w');
        } else out({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } });
    }
});
process.stdin.on('end', () => {
    event('stdin eof');
    if (mode !== 'stubborn') process.exit(0);
});
process.on('SIGTERM', () => {
    event('SIGTERM');
    if (mode !== 'stubborn') process.exit(0);
});
setInterval(() => {}, 1000);
