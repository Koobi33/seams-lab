# OpenAI Agents JS: Stop while the model streams a tool call makes the OpenAI conversation unusable

A streamed run uses `conversationId`. The user presses Stop after the model has streamed a tool call and before the response is complete.

```
npm install
node repro.mjs
```

With `@openai/agents` 0.25.0 and `main` at 9624730a:

```
stop while the model streams the call
  first run, cancelled: true
  run(agent, stream.state): 400 No tool output found for function call call_1.
  the next message: 400 No tool output found for function call call_1.
stop while the tool runs
  first run, cancelled: true
  run(agent, stream.state): Hello from the model.
  the next message: Hello from the model.
no stop
  first run, cancelled: false
  run(agent, stream.state): Hello from the model.
  the next message: Hello from the model.
```

No API key is needed: a local server stands in for the Responses API. It keeps the conversation and wants an output for every call. The live API answers with the same 400 in openai/openai-agents-js#1190.
