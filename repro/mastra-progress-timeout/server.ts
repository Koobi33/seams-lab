// Minimal stdio MCP server: `slow_job` works for N seconds and reports progress every second.
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod/v4';

const build = () => {
  const server = new McpServer({ name: 'repro', version: '0.0.1' }, { capabilities: { tools: {}, logging: {} } });
  server.registerTool('slow_job', { inputSchema: z.object({ seconds: z.number() }) }, async ({ seconds }, ctx) => {
    const token = ctx.mcpReq._meta?.progressToken;
    for (let done = 0; done < seconds; done++) {
      if (ctx.mcpReq.signal.aborted) {
        console.error(`server: cancelled after ${done}s`);
        return { content: [{ type: 'text', text: 'cancelled' }] };
      }
      if (token !== undefined) await ctx.mcpReq.notify({ method: 'notifications/progress', params: { progressToken: token, progress: done, total: seconds } });
      await new Promise(r => setTimeout(r, 1000));
    }
    return { content: [{ type: 'text', text: `finished ${seconds}s of work` }] };
  });
  return server;
};
void serveStdio(build);
