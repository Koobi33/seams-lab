// Copy to packages/components/nodes/tools/MCP/pagingRepro.ts in a Flowise checkout, then from packages/components:
//   SEAMS_PY=/path/to/python-with-mcp1 SEAMS_SERVER=/abs/path/server_stdio.py npx tsx nodes/tools/MCP/pagingRepro.ts
import { MCPToolkit } from './core'

const main = async () => {
    const toolkit = new MCPToolkit({ command: process.env.SEAMS_PY, args: [process.env.SEAMS_SERVER] }, 'stdio')
    await toolkit.initialize()
    const names = (toolkit.tools ?? []).map((t: any) => t.name)
    console.log(`MCPToolkit returned ${names.length} tools: ${JSON.stringify(names)}`)
}
main().then(() => process.exit(0))
