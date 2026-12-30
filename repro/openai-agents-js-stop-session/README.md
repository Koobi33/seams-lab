# OpenAI Agents JS: Stop drops finished tool calls from the Session

A user stops a streamed run after a tool has run. The Session keeps only the user message, so the next message goes to the model without the tool call. The state saved with `toString()` is rejected.

```
npm install
node repro.mjs
```

No API key is needed: the model is a stub. With `@openai/agents@0.14.2` the saved state still resumes, the Session is missing the call there too.

`node stop-early.mjs` uses the OpenAI client with a local server in place of the API, and the user presses Stop before the first event of the model's next response. The fix in https://github.com/openai/openai-agents-js/pull/3184 covers a stop after that event, this one still loses the call on `main` (be42fe3).
