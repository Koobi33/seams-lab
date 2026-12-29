// A Date in the state of a LangGraph.js graph is a string when it comes back from a checkpoint.
// npm install && node repro.mjs
import { Command, END, entrypoint, interrupt, MemorySaver, START, StateGraph, StateSchema, task } from "@langchain/langgraph";
import { InMemoryCache } from "@langchain/langgraph-checkpoint";
import { z } from "zod";

const State = new StateSchema({ start: z.date() });
const start = new Date("2026-12-30T13:00:00Z");
const kind = (value) => (value instanceof Date ? "Date" : typeof value);
const thread = (id) => ({ configurable: { thread_id: id } });

// 1. A visit waits for an approval. On resume the node runs from its start, and the same line fails.
const visits = new StateGraph(State)
  .addNode("book", (state) => {
    interrupt(`Book ${state.start.toISOString()}?`);
    return {};
  })
  .addEdge(START, "book")
  .addEdge("book", END)
  .compile({ checkpointer: new MemorySaver() });
await visits.invoke({ start }, thread("1"));
console.log("getState().values.start:  ", kind((await visits.getState(thread("1"))).values.start));
const resumed = visits.invoke(new Command({ resume: "yes" }), thread("1"));
console.log("resume:                   ", await resumed.then(() => "ok", (e) => `${e.name}: ${e.message}`));

// 2. The result of a task
const when = task("when", async () => start);
const flow = entrypoint({ name: "flow", checkpointer: new MemorySaver() }, async () => {
  const time = await when();
  interrupt("Go on?");
  return kind(time);
});
await flow.invoke("", thread("2"));
console.log("task() result on resume:  ", await flow.invoke(new Command({ resume: "yes" }), thread("2")));

// 3. A cached node, no interrupt and no checkpointer
const cached = new StateGraph(State)
  .addNode("find", () => ({ start }), { cachePolicy: { ttl: 60 } })
  .addEdge(START, "find")
  .addEdge("find", END)
  .compile({ cache: new InMemoryCache() });
console.log("cached node, first call:  ", kind((await cached.invoke({ start })).start));
console.log("cached node, second call: ", kind((await cached.invoke({ start })).start));
