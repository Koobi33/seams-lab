// MCP stdio server with one tool that never answers. Used by probes/cmp-hang.ts.
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';

void serveStdio(() => {
    const server = new McpServer({ name: 'hang', version: '0.1.0' }, { capabilities: { tools: {} } });
    server.registerTool('hang', { description: 'Never returns' }, async () => new Promise(() => {}));
    return server;
});
