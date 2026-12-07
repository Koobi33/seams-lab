// Minimal stdio MCP server, no SDK, that keeps running after stdin EOF (it still exits on SIGTERM).
// Usage: node server.mjs <event log>. Events (start, stdin eof, SIGTERM) go to the log with pid and timestamp.
import { appendFileSync } from 'node:fs';

const LOG = process.argv[2];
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
            out({ jsonrpc: '2.0', id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'lingers', version: '1.0.0' } } });
        else if (method === 'tools/list')
            out({ jsonrpc: '2.0', id, result: { tools: [{ name: 'echo', inputSchema: { type: 'object' } }] } });
        else out({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } });
    }
});
process.stdin.on('end', () => event('stdin eof')); // and keep running
process.stdout.on('error', () => {}); // goose is gone; writes would fail
process.on('SIGTERM', () => {
    event('SIGTERM');
    process.exit(0);
});
setInterval(() => {}, 1000);
