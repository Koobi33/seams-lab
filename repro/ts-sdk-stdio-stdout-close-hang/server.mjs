// Minimal stdio MCP server, no SDK. Tool `closeout` closes stdout without answering and keeps running.
// Optional: `node server.mjs <pidfile>` writes the server pid there.
import { closeSync, openSync, writeFileSync } from 'node:fs';

if (process.argv[2]) writeFileSync(process.argv[2], String(process.pid));
const out = msg => process.stdout.write(JSON.stringify(msg) + '\n');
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
setInterval(() => {}, 1000); // keep running after stdout is gone
