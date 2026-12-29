// A stdio MCP server without dependencies. It has one tool, pay_bill.
import { createInterface } from 'node:readline';

const results = {
  initialize: (p) => ({
    protocolVersion: p.protocolVersion,
    capabilities: { tools: {} },
    serverInfo: { name: 'books', version: '1' },
  }),
  'tools/list': () => ({
    tools: [
      {
        name: 'pay_bill',
        description: 'Pays an open bill',
        inputSchema: { type: 'object', properties: { bill: { type: 'string' } } },
      },
    ],
  }),
};

createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  const reply = results[method]
    ? { result: results[method](params) }
    : { error: { code: -32601, message: 'Method not found' } };
  console.log(JSON.stringify({ jsonrpc: '2.0', id, ...reply }));
});
