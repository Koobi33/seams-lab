// Scenario "long": a healthy tool that runs longer than the client's request timeout and sends progress every second.
// Baseline on the MCP TS SDK v1 client: what a fixed timeout does, and what keeps the call alive.
// Usage: npx tsx probes/long-timeout.ts [jobSeconds=8] [timeoutMs=5000]
// Hunting a client: run the same tool through it and check whether it kills a call that is still reporting
// progress, what the agent sees, and whether the agent can set the timeout itself (Freehand: model-set timeouts).
import { Client } from 'mcp-sdk-v1/client/index.js';
import { StdioClientTransport } from 'mcp-sdk-v1/client/stdio.js';
import path from 'node:path';

const job = Number(process.argv[2] ?? 8);
const timeout = Number(process.argv[3] ?? 5000);
const server = path.resolve(import.meta.dirname, '../server/server.ts');

async function run(label: string, opts: Record<string, unknown>) {
    const client = new Client({ name: 'long-probe', version: '0' });
    await client.connect(new StdioClientTransport({ command: 'npx', args: ['tsx', server], stderr: 'ignore' }));
    let progress = 0;
    const t0 = Date.now();
    try {
        const r = await client.callTool({ name: 'slow_progress', arguments: { seconds: job } }, undefined, {
            timeout,
            onprogress: () => void progress++,
            ...opts
        });
        console.log(`${label}: ok after ${Date.now() - t0} ms, ${progress} progress events: ${JSON.stringify(r.content)}`);
    } catch (e) {
        console.log(`${label}: FAILED after ${Date.now() - t0} ms, ${progress} progress events: ${(e as Error).message}`);
    } finally {
        await client.close();
    }
}

await run('fixed timeout', {});
await run('resetTimeoutOnProgress', { resetTimeoutOnProgress: true });
await run('resetTimeoutOnProgress + maxTotalTimeout', { resetTimeoutOnProgress: true, maxTotalTimeout: timeout + 1000 });
