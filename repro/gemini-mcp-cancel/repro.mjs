// Cancelling a Gemini CLI MCP tool call: the request is never cancelled on the server.
// npm install && node repro.mjs   (GEMINI_CORE=/path/to/packages/core/dist/index.js to test a local build)
import { readFileSync, rmSync } from 'node:fs';
const logFile = new URL('server.log', import.meta.url);
rmSync(logFile, { force: true });
const core = await import(process.env.GEMINI_CORE ?? '@google/gemini-cli-core');

// Same path the CLI uses: connectToMcpServer + discoverTools, then the tool invocation.
const cfg = new core.MCPServerConfig('node', [new URL('server.mjs', import.meta.url).pathname]);
const ctx = { sanitizationConfig: {}, emitMcpDiagnostic: () => {}, isTrustedFolder: () => true };
const mcp = await core.connectToMcpServer('0.0.0', 'lab', cfg, false, new core.WorkspaceContext(process.cwd()), ctx);
const bus = new core.MessageBus(new core.PolicyEngine(), false, true);
const [tool] = await core.discoverTools('lab', cfg, mcp, ctx, bus);

const controller = new AbortController();
setTimeout(() => controller.abort(), 1000); // what Esc does in the CLI
const t0 = Date.now();
try {
    await tool.build({ seconds: 5 }).execute({ abortSignal: controller.signal });
    console.log(`execute resolved after ${Date.now() - t0} ms`);
} catch (e) {
    console.log(`execute rejected after ${Date.now() - t0} ms: ${e.message}`);
}
await new Promise(r => setTimeout(r, 5000)); // let the server finish or report the cancel
console.log(readFileSync(logFile, 'utf8').trim());
await mcp.close();
process.exit(0);
