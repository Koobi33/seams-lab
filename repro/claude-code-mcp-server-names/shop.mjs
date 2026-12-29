// A stdio MCP server without dependencies: node shop.mjs <sales> [start delay in ms]. One tool, today_sales.
import { createInterface } from 'node:readline';
const [sales, delay = 0] = process.argv.slice(2);
const results = {
  initialize: p => ({ protocolVersion: p.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'shop', version: '1' } }),
  'tools/list': () => ({ tools: [{ name: 'today_sales', description: 'Sales of this shop today', inputSchema: { type: 'object', properties: {} } }] }),
  'tools/call': () => ({ content: [{ type: 'text', text: sales }] }),
};
setTimeout(() => createInterface({ input: process.stdin }).on('line', line => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  const reply = results[method] ? { result: results[method](params) } : { error: { code: -32601, message: 'Method not found' } };
  console.log(JSON.stringify({ jsonrpc: '2.0', id, ...reply }));
}), delay);
