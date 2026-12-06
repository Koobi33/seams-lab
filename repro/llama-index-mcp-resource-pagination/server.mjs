// resources/list and resources/templates/list answer in two pages; second_page_* is only on page 2.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
    ListResourcesRequestSchema,
    ListResourceTemplatesRequestSchema,
    ListToolsRequestSchema,
    ReadResourceRequestSchema
} from '@modelcontextprotocol/sdk/types.js';

const resource = name => ({ uri: `lab://${name}`, name, mimeType: 'text/plain' });
const template = name => ({ uriTemplate: `lab://${name}/{id}`, name, mimeType: 'text/plain' });
const paged = (key, make, first, second) => async req =>
    req.params?.cursor === 'page2' ? { [key]: [make(second)] } : { [key]: [make(first)], nextCursor: 'page2' };

const server = new Server({ name: 'paged', version: '1.0.0' }, { capabilities: { tools: {}, resources: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [] }));
server.setRequestHandler(ListResourcesRequestSchema, paged('resources', resource, 'first_page_resource', 'second_page_resource'));
server.setRequestHandler(ListResourceTemplatesRequestSchema, paged('resourceTemplates', template, 'first_page_template', 'second_page_template'));
server.setRequestHandler(ReadResourceRequestSchema, async req => ({
    contents: [{ uri: req.params.uri, mimeType: 'text/plain', text: req.params.uri }]
}));
await server.connect(new StdioServerTransport());
