// The same for the TypeScript SDK. Run it as: python model.py node repro.mjs
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSdkMcpServer, query, tool } from '@anthropic-ai/claude-agent-sdk';

const home = mkdtempSync(join(tmpdir(), 'home-')), WAIT = 15;
const env = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: home, ANTHROPIC_API_KEY: 'not-used', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
const shop = () => createSdkMcpServer({ name: 'shop', tools: [tool('order_status', 'The status of an order', {}, async () => ({ content: [{ type: 'text', text: 'open' }] }))] });
const APPS = {
  plain: () => ({}),
  'with a tool': () => ({ mcpServers: { shop: shop() } }),
  'with a hook': () => ({ hooks: { PreToolUse: [{ hooks: [async () => ({})] }] } }),
  'with canUseTool': () => ({ canUseTool: async (name, input) => ({ behavior: 'allow', updatedInput: input }) }),
};

async function handle(uuid, text, app, session) {
  async function* prompt() { yield { type: 'user', uuid, message: { role: 'user', content: text }, parent_tool_use_id: null }; }
  const q = query({ prompt: prompt(), options: { resume: session, env, cwd: home, settingSources: [], ...app() } });
  let answer, late = false;
  const timer = setTimeout(() => { late = true; q.close(); }, WAIT * 1000);
  try { for await (const m of q) if (m.type === 'result') { answer = m.result; session = m.session_id; } } catch (e) { if (!late) throw e; }
  clearTimeout(timer);
  return { answer, session, late };
}

for (const [name, app] of Object.entries(APPS)) {
  const id = randomUUID(), first = await handle(id, 'Where is my order?', app), again = await handle(id, 'Where is my order?', app, first.session);
  console.log(name.padEnd(18), `first delivery: '${first.answer}'; second delivery:`, again.late ? `query() has not finished after ${WAIT} s` : `query() finished, result ${again.answer}`);
}
process.exit(0);
