// tools/list and prompts/list answer in two pages; second_page_* is only on page 2.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, GetPromptRequestSchema, ListPromptsRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const tool = name => ({ name, description: `Tool ${name}`, inputSchema: { type: 'object', properties: {} } });
const prompt = name => ({ name, description: `Prompt ${name}` });
const paged = (key, make, first, second) => async req =>
    req.params?.cursor === 'page2' ? { [key]: [make(second)] } : { [key]: [make(first)], nextCursor: 'page2' };

const server = new Server({ name: 'paged', version: '1.0.0' }, { capabilities: { tools: {}, prompts: {} } });
server.setRequestHandler(ListToolsRequestSchema, paged('tools', tool, 'first_page_tool', 'second_page_tool'));
server.setRequestHandler(ListPromptsRequestSchema, paged('prompts', prompt, 'first_page_prompt', 'second_page_prompt'));
server.setRequestHandler(CallToolRequestSchema, async req => ({ content: [{ type: 'text', text: `${req.params.name} ran` }] }));
server.setRequestHandler(GetPromptRequestSchema, async req => ({ messages: [{ role: 'user', content: { type: 'text', text: req.params.name } }] }));
await server.connect(new StdioServerTransport());
