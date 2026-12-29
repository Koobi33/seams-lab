# OpenAI Agents JS: one failed Session write at the first approval pause loses the user message

A support agent refunds two orders, and each refund waits for an approval. The database behind the Session fails once, and the app approves and resumes as usual. If the write failed at the first pause of a streamed run, the finished chat has the tool calls, their results and the answer, but not the user message. No error is raised after the pause.

```
npm install
node repro.mjs
```

The script fails the write at the first or at the second pause, and resumes from the state in memory or from `RunState.fromString`:

- first pause, the write fails: the user message is missing (0.25.0 and `main` at 9624730a)
- first pause, the write is committed and then fails: the first tool call is stored twice (0.25.0 and `main`)
- second pause, the write fails: one tool result is stored twice on 0.25.0, fixed on `main` by openai/openai-agents-js#3125

No API key is needed: the model is a stub.
