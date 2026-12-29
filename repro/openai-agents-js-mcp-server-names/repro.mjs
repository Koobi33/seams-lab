// Tool names of two MCP servers, with and without the other one connected.
import { Agent, MCPServerStdio, RunContext, connectMcpServers } from '@openai/agents';

const UP = { command: process.execPath, args: ['server.mjs'] };
const DOWN = { command: 'false' };

async function show(title, ...servers) {
  const mcp = await connectMcpServers(
    servers.map(([name, params]) => new MCPServerStdio({ ...params, name })),
  );
  const agent = new Agent({
    name: 'desk',
    mcpServers: mcp.active,
    mcpConfig: { includeServerInToolNames: true },
  });
  for (const tool of await agent.getAllTools(new RunContext())) {
    console.log(`${title}: ${tool.name} (${tool.description})`);
  }
  await mcp.close();
}

for (const [tokyo, osaka] of [['tokyo', 'osaka'], ['東京', '大阪']]) {
  await show('both connected', [tokyo, UP], [osaka, UP]);
  await show(`only ${tokyo}`, [tokyo, UP], [osaka, DOWN]);
  await show(`only ${osaka}`, [tokyo, DOWN], [osaka, UP]);
  console.log();
}
