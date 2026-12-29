# OpenAI Agents JS: Stop during a tool call makes the OpenAI conversation unusable

A guest asks for a room and presses Stop while the booking tool runs. Then the guest writes again in the same conversation.

```
npm install
node repro.mjs
```

With `@openai/agents` 0.25.0 and `main` at 9624730a, the next message fails with `400 No tool output found for function call call_1.`:

- after a stop while the tool runs, with `conversationId` or `previousResponseId`, with or without streaming
- after a stop while the model streams the call (openai/openai-agents-js#1190)

No API key is needed: a local server stands in for the Responses API. It keeps the conversation and wants an output for every call.
