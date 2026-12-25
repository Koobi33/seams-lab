// What goose gives its model for each call. Usage: npx tsx repro/rmcp-sse-ignored-lines/goose.ts <goose binary> <url>
import { gooseClient } from '../../adapters/goose.ts';

const [bin, url] = process.argv.slice(2);
const goose = await gooseClient(bin, [], {}, ['--with-streamable-http-extension', url]);
console.log(goose.version);
for (const name of ['plain', 'unknown_field', 'repeated_retry', 'plain']) console.log(name, JSON.stringify(await goose.call(name, {}).catch(e => String(e))));
await goose.close();
process.exit(0);
