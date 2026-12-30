// node repro.mjs: starts the JS Agent Server with agent.mjs and opens a page with useStream({ tools }).
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JSDOM } from "jsdom";

const API = "http://localhost:2024";
const CHARGES = join(mkdtempSync(join(tmpdir(), "charges-")), "log");
writeFileSync(CHARGES, "");
const server = spawn("npx", ["langgraphjs", "dev", "--no-browser", "--port", "2024"], { env: { ...process.env, CHARGES }, stdio: "ignore", detached: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const get = async (path) => (await fetch(API + path)).json();
while (!(await fetch(API + "/ok").then((r) => r.ok, () => false))) await sleep(200);

const { window } = new JSDOM('<div id="root"></div>', { url: "http://localhost/" });
Object.assign(globalThis, { window, document: window.document, localStorage: window.localStorage });
const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useStream } = await import("@langchain/react");
const { memoryPut } = await import("./tools.mjs");

const tools = [
  memoryPut.implement(async ({ key, value }) => {
    localStorage.setItem(`agent-memory:${key}`, JSON.stringify(value));
    return { success: true, key };
  }),
];
let stream;
function Chat() {
  stream = useStream({ apiUrl: API, assistantId: "agent", tools });
  return null;
}
createRoot(document.getElementById("root")).render(createElement(Chat));
while (!stream) await sleep(20);

void stream.submit({ messages: [{ type: "human", content: "Remember my name, Ada, and charge the deposit of order 1042." }] });
while (stream.messages.at(-1)?.text !== "Done.") await sleep(100);
await sleep(1000);

const runs = (await get(`/threads/${stream.threadId}/runs`)).sort((a, b) => a.created_at.localeCompare(b.created_at));
console.log("runs:", runs.map((run) => `${run.status} (${run.multitask_strategy})`).join(", "));
console.log("tool results in the chat:", stream.messages.filter((m) => m.type === "tool").map((m) => m.name).join(", "));
console.log("deposit charged:", readFileSync(CHARGES, "utf8").trim().split("\n").length, "times");
process.kill(-server.pid);
process.exit();
