// node two_tools.mjs: the same line with the Python Agent Server and two headless tools in one response (5 chats).
// Needs Python: pip install "langgraph-cli[inmem]==0.5.2" langgraph-api==0.20.7 langchain==1.7.1
import { spawn } from "node:child_process";
import { JSDOM } from "jsdom";

const API = "http://localhost:2025";
const server = spawn(process.env.LANGGRAPH ?? "langgraph", ["dev", "--no-browser", "--no-reload", "--port", "2025"], { cwd: new URL("./python", import.meta.url), stdio: "ignore", detached: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const get = async (path) => (await fetch(API + path)).json();
while (!(await fetch(API + "/ok").then((r) => r.ok, () => false))) await sleep(200);

const { window } = new JSDOM("", { url: "http://localhost/" });
Object.assign(globalThis, { window, document: window.document });
const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useStream } = await import("@langchain/react");
const { memoryPut } = await import("./tools.mjs");

// Each tool takes 30 ms.
const tools = [memoryPut.implement(async ({ key }) => (await sleep(30), { success: true, key }))];
let lost = 0;
for (let chat = 1; chat <= 5; chat++) {
  let stream;
  function Chat() {
    stream = useStream({ apiUrl: API, assistantId: "agent", tools });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  root.render(createElement(Chat));
  while (!stream) await sleep(20);
  void stream.submit({ messages: [{ type: "human", content: "Remember my name, Ada, and my city, Riga." }] });
  await sleep(3000);

  const { values, tasks } = await get(`/threads/${stream.threadId}/state`);
  const open = tasks.flatMap((task) => task.interrupts).length;
  lost += open > 0;
  console.log(`chat ${chat}: tool results ${values.messages.filter((m) => m.type === "tool").length} of 2, calls still open ${open}, page: ${stream.isLoading ? "loading" : "idle"}, error ${stream.error ?? "none"}, last message "${stream.messages.at(-1).text}"`);
  root.unmount();
}
console.log(`${lost} of 5 chats lost a result`);
process.kill(-server.pid);
process.exit();
