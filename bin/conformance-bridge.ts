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
    'elicitation-sep1034-client-defaults': ['test_client_elicitation_defaults', {}],
    'http-standard-headers': ['test_headers', {}]
};
// http-invalid-tool-headers: the mock's tools with minimal valid arguments. The bridge calls the ones the client's own
// tool list still holds, so a tool the client keeps reaches the server and fails the harness's MUST NOT call check.
const HEADER_TOOLS: Record<string, Record<string, unknown>> = {
    valid_tool: { region: 'us-west1' }, invalid_empty_header: { value: 'x' }, invalid_object_header: { data: {} },
    invalid_array_header: { items: [] }, invalid_null_header: { nil: null }, invalid_number_header: { score: 1 },
    invalid_duplicate_same_case: { field1: 'x', field2: 'x' }, invalid_duplicate_diff_case: { field1: 'x', field2: 'x' },
    invalid_space_in_name: { value: 'x' }, invalid_colon_in_name: { value: 'x' }, invalid_non_ascii_name: { value: 'x' },
    invalid_control_char_name: { value: 'x' }
};
// Names in whatever the adapter's tools.list returns ({key, def}, a raw MCP list, OpenAI-style functions).
function listedNames(list: unknown): string[] {
    const items = Array.isArray(list) ? list : Array.isArray((list as { tools?: unknown[] })?.tools) ? (list as { tools: unknown[] }).tools : [];
    return items.flatMap((e: any) => [e?.key, e?.name, e?.def?.name, e?.function?.name, e?.def?.function?.name].filter((x) => typeof x === 'string'));
}
// MRTR (SEP-2322): each tool answers with input_required first; the client must retry with its responses.
const MRTR = ['test_mrtr_echo_state', 'test_mrtr_no_state', 'test_mrtr_unrelated', 'test_mrtr_no_result_type'].map(n => [n, {}] as const);
// Scenarios that hand the client its calls through MCP_CONFORMANCE_CONTEXT (http-custom-headers).
const ctxCalls: { name: string; arguments: Record<string, unknown> }[] = JSON.parse(process.env.MCP_CONFORMANCE_CONTEXT ?? '{}').toolCalls ?? [];
const elicit = /elicitation.*defaults|sep-2322/.test(scenario);
const env: Record<string, string> = elicit ? { SEAMS_ELICIT: '1' } : {};
if (elicit) process.env.SEAMS_ELICIT_EMPTY = '1';

// The revision the runner targets; adapters map it onto the client's own option (openai-agents-js has none).
if (process.env.MCP_CONFORMANCE_PROTOCOL_VERSION) process.env.SEAMS_PROTOCOL_VERSION = process.env.MCP_CONFORMANCE_PROTOCOL_VERSION;
// The schema object of json_schema_2020_12_tool inside whatever the adapter's tools.list returns ({key, def}, a raw
// MCP list, an OpenAI-style function): the first object whose properties include the fixture's contactMethod.
function focalSchema(list: unknown): Record<string, unknown> | undefined {
    const items = Array.isArray(list) ? list : Array.isArray((list as { tools?: unknown[] })?.tools) ? (list as { tools: unknown[] }).tools : [];
    const entry = items.find((e: any) => /json_schema_2020_12_tool/.test(String(e?.key ?? e?.name ?? '')));
    const walk = (v: unknown): Record<string, unknown> | undefined => {
        if (!v || typeof v !== 'object') return;
        const o = v as Record<string, unknown>;
        if (o.properties && typeof o.properties === 'object' && 'contactMethod' in (o.properties as object)) return o;
        for (const x of Object.values(o)) { const r = walk(x); if (r) return r; }
    };
    return walk(entry);
}
const client = await make(env, { url });
// conformance-report.ts run reads the client version from this line in the harness's stderr.txt.
console.error(`seams-lab client version: ${client.version}`);
let code = 0;
try {
    // Apps list tools before calling them; x-mcp-header mirroring and $ref handling depend on that list.
    const listed = await client.extra?.['tools.list']?.();
    // json-schema-2020-12-preservation: echo back the focal tool's inputSchema as the client holds it for the model
    // (tools.list in the adapters). Without that list there is nothing of the client's to echo, so no call is made.
    const preserved = scenario === 'json-schema-2020-12-preservation' ? focalSchema(listed) : undefined;
    if (scenario === 'json-schema-2020-12-preservation' && !preserved) console.error('no client-side schema for json_schema_2020_12_tool (adapter has no tools.list)');
    let headerCalls: (readonly [string, Record<string, unknown>])[] | undefined;
    if (scenario === 'http-invalid-tool-headers') {
        const names = listed === undefined ? undefined : listedNames(listed);
        const kept = names && Object.keys(HEADER_TOOLS).filter((t) => names.some((n) => n === t || n.endsWith(`_${t}`) || n.endsWith(`.${t}`) || n.endsWith(`-${t}`)));
        // Without the client's list there is nothing to measure, so no call is made (the valid-tool check fails: adapter).
        console.error(names ? `client tool list keeps: ${kept!.join(', ') || '(none of the mock tools)'}` : 'no client-side tool list (adapter has no tools.list); no call made');
        headerCalls = (kept ?? []).map((t) => [t, HEADER_TOOLS[t]] as const);
    }
    const calls = ctxCalls.length ? ctxCalls.map(c => [c.name, c.arguments] as const) : scenario === 'sep-2322-client-request-state' ? MRTR : preserved ? [['json_schema_echo', { schema: preserved }] as const] : headerCalls ? headerCalls : TOOL[scenario] ? [TOOL[scenario]] : [];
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
