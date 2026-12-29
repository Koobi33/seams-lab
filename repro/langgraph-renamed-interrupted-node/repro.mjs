import { Annotation, Command, interrupt, MemorySaver, START, StateGraph } from "@langchain/langgraph";

const State = Annotation.Root({ order: Annotation(), paid: Annotation() });
const checkpointer = new MemorySaver();
const config = { configurable: { thread_id: "1" } };

const release = (node) =>
  new StateGraph(State)
    .addNode(node, () => ({ paid: interrupt("Pay the deposit of 40.00?") }))
    .addEdge(START, node)
    .compile({ checkpointer });

await release("ask").invoke({ order: "cake" }, config); // waits at interrupt()

const graph = release("approve"); // the next release renames the node
console.log((await graph.getState(config)).next);
console.log(await graph.invoke(new Command({ resume: true }), config));
