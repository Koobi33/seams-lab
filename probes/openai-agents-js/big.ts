// openai-agents-js 0.23.1: a 40 MB tool result over stdio, then a normal call on the same MCPServerStdio.
// Run: npx tsx probes/openai-agents-js/big.ts
import path from 'node:path';
import { MCPServerStdio } from '@openai/agents';
const ROOT = path.resolve(import.meta.dirname, '../..');
const server = new MCPServerStdio({ name: 'lab', command: 'npx', args: ['tsx', path.join(ROOT, 'server/server.ts')] });
await server.connect();
for (const [name, args] of [['big_output', { bytes: Number(process.argv[2] ?? 40 * 1024 * 1024) }], ['weather', { city: 'after-big' }]] as const) {
    const t0 = Date.now();
    try {
        const r = await server.callTool(name, args);
        console.log(name, 'ok', Date.now() - t0, 'ms', JSON.stringify(r).length, 'chars', JSON.stringify(r).slice(0, 120));
    } catch (e) {
        console.log(name, 'threw', Date.now() - t0, 'ms', String(e).slice(0, 300));
    }
}
await server.close();
