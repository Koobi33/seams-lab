# OpenAI Agents JS: a run that reaches maxTurns leaves its finished turns out of the Session

An agent refunds 12 orders, one per turn, and stops at the default limit of 10 turns. The Session has none of the 10 refunds. After "Continue." a streamed run sends them again, and a non-streamed run no longer knows the task.

```
npm install
node repro.mjs
```

The script tries three ways to go on after the limit (a new message, `error.state`, a state restored with `RunState.fromString`), each with a streamed and a non-streamed run. It counts repeated refunds and shows what the Session holds.

No API key is needed: the model is a stub.
