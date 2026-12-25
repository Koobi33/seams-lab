// What goose gives its model for each call. Usage: npx tsx repro/rmcp-lone-surrogate/goose.ts <goose binary> [extension timeout, s]
import path from 'node:path';
import { gooseClient } from '../../adapters/goose.ts';

const [bin, timeout = '20'] = process.argv.slice(2);
const server = path.join(import.meta.dirname, 'server.mjs');
const goose = await gooseClient(bin, [process.execPath, server, 'stdio'], { SEAMS_TIMEOUT_MS: String(Number(timeout) * 1000) });
console.log(goose.version);
for (const name of ['preview_ok', 'preview_cut', 'preview_ok']) {
    const start = Date.now();
    const result = await goose.call(name, {}).catch(e => String(e));
    console.log(name, `${((Date.now() - start) / 1000).toFixed(1)} s`, JSON.stringify(result));
}
await goose.close();
process.exit(0);
