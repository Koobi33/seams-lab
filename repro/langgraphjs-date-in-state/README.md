# LangGraph.js: a Date in the graph state comes back from a checkpoint as a string

A clinic's graph asks a person before it books a visit. The state schema says `start: z.date()`. The first run pauses at `interrupt()`. On resume the node runs again from its start, `state.start` is now a string, and `state.start.toISOString()` throws.

```
npm install
node repro.mjs
```

With @langchain/langgraph 1.8.2, @langchain/langgraph-checkpoint 1.2.3 and `main` at fbe556ad:

```
getState().values.start:   string
resume:                    TypeError: state.start.toISOString is not a function
task() result on resume:   string
cached node, first call:   Date
cached node, second call:  string
```

No API key is needed, there is no model.
