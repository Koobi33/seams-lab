// paging scenarios: tools/list, prompts/list, resources/list and resources/templates/list each answer in two pages;
// the second_page_* item is only on page 2. A client that ignores nextCursor never sees it.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
    CallToolRequestSchema,
    GetPromptRequestSchema,
    ListPromptsRequestSchema,
    ListResourcesRequestSchema,
    ListResourceTemplatesRequestSchema,
    ListToolsRequestSchema,
    ReadResourceRequestSchema
} from '@modelcontextprotocol/sdk/types.js';

const tool = name => ({ name, description: `Tool ${name}`, inputSchema: { type: 'object', properties: {} } });
const prompt = name => ({ name, description: `Prompt ${name}` });
const resource = name => ({ uri: `lab://${name}`, name, mimeType: 'text/plain' });
const template = name => ({ uriTemplate: `lab://${name}/{id}`, name, mimeType: 'text/plain' });
// Same two-page shape for every list method.
// SEAMS_CURSOR overrides the cursor (cursoropaque: characters that a URL or base64 decode, trim or JSON re-encode would change).
const CURSOR = process.env.SEAMS_CURSOR ?? 'page2';
const paged = (key, make, first, second) => async req => {
    const c = req.params?.cursor;
    if (c !== undefined && c !== CURSOR) process.stderr.write(`[paged] cursor mismatch: got ${JSON.stringify(c)}\n`);
    return c === CURSOR ? { [key]: [make(second)] } : { [key]: [make(first)], nextCursor: CURSOR };
};

const server = new Server({ name: 'paged', version: '1.0.0' }, { capabilities: { tools: {}, prompts: {}, resources: {} } });
server.setRequestHandler(ListToolsRequestSchema, paged('tools', tool, 'first_page_tool', 'second_page_tool'));
server.setRequestHandler(ListPromptsRequestSchema, paged('prompts', prompt, 'first_page_prompt', 'second_page_prompt'));
server.setRequestHandler(ListResourcesRequestSchema, paged('resources', resource, 'first_page_resource', 'second_page_resource'));
server.setRequestHandler(ListResourceTemplatesRequestSchema, paged('resourceTemplates', template, 'first_page_template', 'second_page_template'));
server.setRequestHandler(CallToolRequestSchema, async req => ({ content: [{ type: 'text', text: `${req.params.name} ran` }] }));
server.setRequestHandler(GetPromptRequestSchema, async req => ({
    messages: [{ role: 'user', content: { type: 'text', text: `${req.params.name} text` } }]
}));
server.setRequestHandler(ReadResourceRequestSchema, async req => ({
    contents: [{ uri: req.params.uri, mimeType: 'text/plain', text: `${req.params.uri.replace('lab://', '')} text` }]
}));
await server.connect(new StdioServerTransport());
