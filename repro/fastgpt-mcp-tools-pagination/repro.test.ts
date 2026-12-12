// Copy to packages/service/test/core/app/mcpPagingRepro.test.ts in a FastGPT checkout, then:
//   python server.py 8769 &
//   MCP_URL=http://127.0.0.1:8769/mcp pnpm vitest run packages/service/test/core/app/mcpPagingRepro.test.ts
import { getTestInstanceConfig } from '@test/utils/instanceConfigSnapshot';
import { it } from 'vitest';
import { MCPClient } from '../../../core/app/mcp';

it('MCPClient.getTools against a server that pages tools/list', async () => {
  getTestInstanceConfig().security.checkInternalIp = false; // the test server is on 127.0.0.1
  const client = new MCPClient({ url: process.env.MCP_URL!, headers: {} });
  try {
    const tools = await client.getTools();
    console.log(`getTools returned ${tools.length} tools: ${JSON.stringify(tools.map((t) => t.name))}`);
  } finally {
    await client.closeConnection();
  }
});
