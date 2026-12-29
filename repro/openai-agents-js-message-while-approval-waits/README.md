# OpenAI Agents JS: a message sent while an approval is pending

A tool call waits for approval. The user writes again in the same chat, and the app starts a new run with the same `Session`. Then the call is approved.

```
npm install
node repro.mjs
```

With `@openai/agents` 0.25.0:

- step 2: the pending call is not in the model's input, so the model sees a request that nobody has acted on
- steps 4 and 5: the session has the call and its result with other messages in between. The Chat Completions API does not accept that order, so every later message in the chat fails with a 400

The Python docs warn about this ([New messages while approval is pending](https://openai.github.io/openai-agents-python/sessions/)), the JS docs do not.

No API key is needed: a `fetch` in the script stands in for the API and applies its rule for tool messages.
