// Runs a seams-lab client adapter as a conformance `--command`:
//   conformance client --command "tsx bin/conformance-bridge.ts <client>" --scenario <s>
// The runner appends the server URL as the last argv and sets MCP_CONFORMANCE_SCENARIO.
import { CLIENTS } from './seams-lab.ts';

const [name] = process.argv.slice(2);
const url = process.argv.at(-1)!;
const scenario = process.env.MCP_CONFORMANCE_SCENARIO ?? '';
const make = CLIENTS[name];
if (!make || !url.startsWith('http')) {
    console.error(`usage: conformance-bridge.ts <${Object.keys(CLIENTS).join('|')}> <server-url>`);
    process.exit(2);
}
// The tool each scenario's mock serves; initialize and request-metadata only need the client to connect.
const TOOL: Record<string, [string, Record<string, unknown>]> = {
    tools_call: ['add_numbers', { a: 2, b: 3 }],
    'tools-call': ['add_numbers', { a: 2, b: 3 }],
    'sse-retry': ['test_reconnection', {}],
    'elicitation-defaults': ['test_client_elicitation_defaults', {}],
    'elicitation-sep1034-client-defaults': ['test_client_elicitation_defaults', {}]
};
const elicit = /elicitation.*defaults/.test(scenario);
const env: Record<string, string> = elicit ? { SEAMS_ELICIT: '1' } : {};
if (elicit) process.env.SEAMS_ELICIT_EMPTY = '1';

// The revision the runner targets; adapters map it onto the client's own option (openai-agents-js has none).
if (process.env.MCP_CONFORMANCE_PROTOCOL_VERSION) process.env.SEAMS_PROTOCOL_VERSION = process.env.MCP_CONFORMANCE_PROTOCOL_VERSION;
const client = await make(env, { url });
let code = 0;
try {
    const t = TOOL[scenario];
    if (t) console.log(JSON.stringify(await client.call(t[0], t[1])).slice(0, 300));
} catch (e) {
    console.error(`call failed: ${(e as Error).message}`);
    code = 1;
} finally {
    await client.close().catch(() => {});
}
process.exit(code);
