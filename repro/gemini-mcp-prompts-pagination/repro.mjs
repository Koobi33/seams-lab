// Gemini CLI: MCP prompts on page 2 of prompts/list never become slash commands.
// npm install && node repro.mjs   (GEMINI_CORE=/path/to/packages/core/dist/index.js to test a local build)
const core = await import(process.env.GEMINI_CORE ?? '@google/gemini-cli-core');

// Same path the CLI uses at startup: connectToMcpServer, then discoverPrompts and discoverResources.
const cfg = new core.MCPServerConfig('node', [new URL('server.mjs', import.meta.url).pathname]);
const ctx = { sanitizationConfig: {}, emitMcpDiagnostic: () => {}, isTrustedFolder: () => true };
const mcp = await core.connectToMcpServer('0.0.0', 'lab', cfg, false, new core.WorkspaceContext(process.cwd()), ctx);
const prompts = await core.discoverPrompts('lab', mcp, ctx);
const resources = await core.discoverResources('lab', mcp, ctx);
console.log('prompts:  ', prompts.map(p => p.name));
console.log('resources:', resources.map(r => r.name));
await mcp.close();
process.exit(0);
