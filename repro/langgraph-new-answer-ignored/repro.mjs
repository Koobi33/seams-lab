// npm install @langchain/langgraph@1.8.2 @langchain/core@1.5.7 && node repro.mjs
import { Annotation, Command, interrupt, MemorySaver, START, StateGraph } from "@langchain/langgraph";

let bankIsDown = true;

function pay() {
  const approved = interrupt("Pay the deposit of 40.00?");
  console.log("the node gets", approved);
  if (approved && bankIsDown) throw new Error("the bank does not answer");
  return { paid: approved };
}

const graph = new StateGraph(Annotation.Root({ paid: Annotation() }))
  .addNode("pay", pay)
  .addEdge(START, "pay")
  .compile({ checkpointer: new MemorySaver() });
const config = { configurable: { thread_id: "1" } };

await graph.invoke({}, config);
await graph.invoke(new Command({ resume: true }), config).catch((error) => console.log(String(error)));
const { tasks } = await graph.getState(config);
console.log("still open:", tasks.flatMap((task) => task.interrupts.map((i) => i.value)));

bankIsDown = false;
console.log(await graph.invoke(new Command({ resume: false }), config));
