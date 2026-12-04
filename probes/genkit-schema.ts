// Genkit MCP tools vs a server whose inputSchema declares "$schema": JSON Schema 2020-12 (MCP TS SDK v2 / zod 4).
import path from 'node:path';
import { genkit } from 'genkit';
import { createMcpClient } from '@genkit-ai/mcp';

const ROOT = path.resolve(import.meta.dirname, '..');
const ai = genkit({});
const mcp = createMcpClient({ name: 'lab', mcpServer: { command: 'npx', args: ['tsx', path.join(ROOT, process.argv[2] ?? 'server/server.ts')] } });
await mcp.ready();
const tools = Object.fromEntries((await mcp.getActiveTools(ai)).map(t => [t.__action.name.split('/').pop()!, t])) as Record<string, any>;
for (const [i, name] of ['weather', 'weather', 'echo', 'weather'].entries()) {
    if (!tools[name]) { console.log(i + 1, name, 'no such tool'); continue; }
    await tools[name](name === 'echo' ? { text: 'hi' } : { city: 'Oslo' }).then(
        (r: any) => console.log(i + 1, name, 'ok', JSON.stringify(r).slice(0, 60)),
        (e: any) => console.log(i + 1, name, 'failed:', String(e?.message ?? e).slice(0, 100))
    );
}
await mcp.disable();
process.exit(0);
