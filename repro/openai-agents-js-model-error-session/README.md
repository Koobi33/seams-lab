# OpenAI Agents JS: a failed model request leaves finished tool calls out of the Session

An agent refunds an order, then the next model request gets a 503. The Session doesn't have the refund, so after "Did it go through?" the agent sends it again.

```
npm install
node repro.mjs
node retry.mjs
```

`repro.mjs` uses a scripted model. `retry.mjs` uses the real `openai` client with a local server instead of the API. Both run the conversation non-streamed and streamed. No API key is needed.
