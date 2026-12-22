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
    'http-invalid-tool-headers': ['valid_tool', { region: 'us-west1' }],
    tools_call: ['add_numbers', { a: 2, b: 3 }],
    'tools-call': ['add_numbers', { a: 2, b: 3 }],
    'sse-retry': ['test_reconnection', {}],
    'elicitation-defaults': ['test_client_elicitation_defaults', {}],
    'elicitation-sep1034-client-defaults': ['test_client_elicitation_defaults', {}],
    'http-standard-headers': ['test_headers', {}]
};
// MRTR (SEP-2322): each tool answers with input_required first; the client must retry with its responses.
const MRTR = ['test_mrtr_echo_state', 'test_mrtr_no_state', 'test_mrtr_unrelated', 'test_mrtr_no_result_type'].map(n => [n, {}] as const);
// Scenarios that hand the client its calls through MCP_CONFORMANCE_CONTEXT (http-custom-headers).
const ctxCalls: { name: string; arguments: Record<string, unknown> }[] = JSON.parse(process.env.MCP_CONFORMANCE_CONTEXT ?? '{}').toolCalls ?? [];
const elicit = /elicitation.*defaults|sep-2322/.test(scenario);
const env: Record<string, string> = elicit ? { SEAMS_ELICIT: '1' } : {};
if (elicit) process.env.SEAMS_ELICIT_EMPTY = '1';

// The revision the runner targets; adapters map it onto the client's own option (openai-agents-js has none).
if (process.env.MCP_CONFORMANCE_PROTOCOL_VERSION) process.env.SEAMS_PROTOCOL_VERSION = process.env.MCP_CONFORMANCE_PROTOCOL_VERSION;
const client = await make(env, { url });
// conformance-report.ts run reads the client version from this line in the harness's stderr.txt.
console.error(`seams-lab client version: ${client.version}`);
let code = 0;
try {
    // Apps list tools before calling them; x-mcp-header mirroring and $ref handling depend on that list.
    await client.extra?.['tools.list']?.();
    const calls = ctxCalls.length ? ctxCalls.map(c => [c.name, c.arguments] as const) : scenario === 'sep-2322-client-request-state' ? MRTR : TOOL[scenario] ? [TOOL[scenario]] : [];
    for (const [name, args] of calls) {
        try { console.log(JSON.stringify(await client.call(name, args)).slice(0, 300)); }
        catch (e) { console.error(`call ${name} failed: ${(e as Error).message}`); code = 1; }
    }
} catch (e) {
    console.error(`call failed: ${(e as Error).message}`);
    code = 1;
} finally {
    await client.close().catch(() => {});
}
process.exit(code);
