# OpenAI Agents JS: a run that stopped right after a handoff can't be restored

`RunState.fromString` throws `Handoff transfer_to_billing not found` when the run stopped before the new agent answered. The same state resumes from memory. 0.1.11 and 0.25.0 behave the same.

```
npm install
node repro.mjs
```

No API key is needed: the models are stubs.
