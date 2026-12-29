// The same prompt fails twice, without and with a uuid. No API key is needed: the model is the local server below.
import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";

// Answers every request like the API does when the account has no credit left.
const api = createServer((req, res) => {
  req.resume().on("end", () => {
    res.writeHead(400, { "content-type": "application/json" });
    res.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." } }));
  });
}).listen(0, "127.0.0.1");
await new Promise((resolve) => api.once("listening", resolve));

const home = mkdtempSync(join(tmpdir(), "repro-"));
const env = { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: home, ANTHROPIC_BASE_URL: `http://127.0.0.1:${api.address().port}`, ANTHROPIC_API_KEY: "local", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" };

for (const uuid of [undefined, randomUUID()]) {
  async function* prompt() {
    yield { type: "user", uuid, message: { role: "user", content: "Say hi" }, parent_tool_use_id: null };
  }
  const seen = [];
  try {
    for await (const m of query({ prompt: prompt(), options: { env, cwd: home, settingSources: [] } })) {
      if (m.type === "result") seen.push(`result: ${m.result}`);
      else if (seen.length) seen.push(`${m.type}: ${m.state}`);
    }
  } catch (e) {
    seen.push(`thrown: ${e.message}`);
  }
  console.log(uuid ? "with a uuid" : "without a uuid", seen);
}
api.close();
