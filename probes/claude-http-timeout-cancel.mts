// Claude Agent SDK over Streamable HTTP: when the CLI's 60 s MCP fetch timeout fires, is the server told?
// A 2025-11-25 session server that answers with plain JSON (no early SSE headers), and a 75 s slow_task.
//   SEAMS_JSON_RESPONSE=1 SEAMS_LEGACY_ONLY=1 SEAMS_EVENT_LOG=/tmp/ev.log npx tsx server/server.ts --http --stateful --port 3394
//   npx tsx probes/claude-http-timeout-cancel.mts http://127.0.0.1:3394/mcp; cat /tmp/ev.log
// 0.3.337 / CLI 2.1.337: the model gets "The operation timed out." at 60 s, no notifications/cancelled reaches the
// server, and the log ends with "slow_task finished all 75s". With SEAMS_JSON_RESPONSE unset (SSE answers) the call
// never times out. Same client with a per-server timeout of 2 s (timeoutcancel scenario) sends the cancel.
import { claudeAgentClient } from '../adapters/claude-agent-sdk.ts';

const url = process.argv[2] ?? 'http://127.0.0.1:3394/mcp';
const c = await claudeAgentClient({ type: 'http', url }, {}, 'probe');
const t0 = Date.now();
try {
    const r = await c.call('slow_task', { seconds: 75 });
    console.log('result', Date.now() - t0, 'ms', JSON.stringify(r).slice(0, 200));
} catch (e) {
    console.log('error', Date.now() - t0, 'ms', String(e));
}
await new Promise(r => setTimeout(r, 20_000)); // let the server finish (or report its cancel)
await c.close();
process.exit(0);
