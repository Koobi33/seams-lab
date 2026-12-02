// Probe: does aborting an AI SDK MCP tool call cancel the work on the server? Usage: tsx agent/cancel-probe.ts [--http URL]
import { createMCPClient } from '@ai-sdk/mcp';
import { Experimental_StdioMCPTransport } from '@ai-sdk/mcp/mcp-stdio';

const i = process.argv.indexOf('--http');
const mcp = await createMCPClient({
    transport: i > 0 ? { type: 'http', url: process.argv[i + 1] } : new Experimental_StdioMCPTransport({ command: 'npx', args: ['tsx', 'server/server.ts'] })
});
const tools = await mcp.tools();
const ac = new AbortController();
setTimeout(() => ac.abort('probe abort'), 2500);
const t0 = Date.now();
try {
    const r = await tools.slow_task.execute!({ seconds: 6 }, { toolCallId: 'probe', messages: [], abortSignal: ac.signal });
    console.log(`resolved after ${Date.now() - t0}ms:`, JSON.stringify(r));
} catch (e) {
    console.log(`rejected after ${Date.now() - t0}ms:`, String(e));
}
await new Promise(r => setTimeout(r, 5000)); // let the server finish or log cancellation
await mcp.close();
