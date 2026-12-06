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
const paged = (key, make, first, second) => async req =>
    req.params?.cursor === 'page2' ? { [key]: [make(second)] } : { [key]: [make(first)], nextCursor: 'page2' };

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
