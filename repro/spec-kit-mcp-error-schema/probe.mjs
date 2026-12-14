// Calls spec-kit's `specify mcp` tools with an MCP TypeScript SDK 1.x client.
// Usage: npm i @modelcontextprotocol/sdk@1 && node probe.mjs <path-to-specify> <project-dir>
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const [specify, cwd = process.cwd()] = process.argv.slice(2);
const client = new Client({ name: 'probe', version: '0' });
await client.connect(new StdioClientTransport({ command: specify, args: ['mcp'], cwd }));
await client.listTools(); // the client caches each tool's outputSchema here

const calls = [
  ['specify_version', {}],
  ['specify_describe_command', { command: 'nope' }],
  ['specify_run_command', { command: 'nope' }],
  ['specify_artifact_list', {}],
  ['specify_artifact_info', { identifier: 'nope' }],
  ['specify_workflow_list', {}],
];
for (const [name, args] of calls) {
  try {
    const r = await client.callTool({ name, arguments: args });
    console.log('OK   ', name, 'isError=' + !!r.isError, r.content?.[0]?.text?.slice(0, 80));
  } catch (e) {
    console.log('THROW', name, e.message.slice(0, 140));
  }
}
await client.close();
