# OpenAI Agents JS: Stop while the model streams a tool call makes the OpenAI conversation unusable

A streamed run uses `conversationId`. The user presses Stop after the model has streamed a tool call and before the response is complete.

```
npm install
node repro.mjs
node parallel-calls.mjs
```

What the live API keeps after a stop differs:

- One call: OpenAI drops the unfinished response and the conversation keeps working ([tested by a maintainer](https://github.com/openai/openai-agents-js/issues/3202)). `repro.mjs` below assumes that the call was kept.
- Several parallel calls, stopped when the first one was added: OpenAI finished the response, the conversation held all the calls, and 5 of 5 next requests got the 400 ([pydantic/pydantic-ai#15816](https://github.com/pydantic/pydantic-ai/issues/15816), measured without this SDK). `parallel-calls.mjs` is this case.

`parallel-calls.mjs` with `@openai/agents` 0.25.0 and `main` at 9624730a:

```
stop after the first call was added
  first run, cancelled: true
  the conversation holds: user, function_call call_1, function_call call_2, function_call call_3
  run(agent, stream.state): 400 No tool output found for function call call_1.
  the next message: 400 No tool output found for function call call_1.
no stop
  first run, cancelled: false
  the conversation holds: user, function_call call_4, function_call call_5, function_call call_6, function_call_output call_4, function_call_output call_5, function_call_output call_6, assistant
  run(agent, stream.state): Hello from the model.
  the next message: Hello from the model.
```

`repro.mjs`:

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

No API key is needed: a local server stands in for the Responses API. It keeps the conversation and wants an output for every call.
