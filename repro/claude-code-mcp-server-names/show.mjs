// Prints the parts of `--output-format stream-json` that matter here.
import { createInterface } from 'node:readline';
createInterface({ input: process.stdin }).on('line', line => {
  const m = JSON.parse(line);
  if (m.subtype === 'init') console.log(`servers: ${m.mcp_servers.map(s => `${s.name} ${s.status}`).join(', ')}\ntools:   ${m.tools.filter(t => t.startsWith('mcp__')).join(', ')}`);
  for (const b of Array.isArray(m.message?.content) ? m.message.content : []) {
    if (b.type === 'tool_use') console.log(`call:    ${b.name}`);
    if (b.type === 'tool_result') console.log(`result:  ${JSON.stringify(b.content)}`);
  }
});
