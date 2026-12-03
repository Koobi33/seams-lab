// LiteLLM MCP gateway: how large a stdio tool response gets through, and what the client sees past that.
// Usage: npx tsx probes/litellm-big.ts [MB...]
import path from 'node:path';
import { litellmClient } from '../adapters/litellm.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const sizes = process.argv.slice(2).map(Number);
const client = await litellmClient(ROOT, ['npx', 'tsx', path.join(ROOT, 'server/server.ts')], {}, 'probe');
for (const mb of sizes.length ? sizes : [1, 5, 9, 11, 20]) {
    const t0 = Date.now();
    const r = await Promise.race([
        client.call('big_output', { bytes: mb * 1024 * 1024 }).then(
            (v: any) => `ok ${JSON.stringify(v).length} bytes${v.isError ? ' isError ' + JSON.stringify(v.content).slice(0, 120) : ''}`,
            (e: any) => `rejected: ${String(e?.message ?? e).slice(0, 160)}`
        ),
        new Promise(res => setTimeout(() => res('still pending after 30s'), 30_000))
    ]);
    console.log(`${mb} MB: ${r} (${Date.now() - t0} ms)`);
}
const after = await client.call('weather', { city: 'after' }).then(() => 'ok', (e: any) => `rejected: ${e?.message}`);
console.log('next small call:', after);
await client.close();
process.exit(0);
