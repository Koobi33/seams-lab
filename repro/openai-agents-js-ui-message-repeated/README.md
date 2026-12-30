# OpenAI Agents JS: `useChat` repeats the assistant's message after every approval

A tool needs approval, the user says yes in a `useChat` page, and the route resumes the run and returns `createAiSdkUiMessageStreamResponse(stream)`. The page keeps the old assistant message and appends a second one that repeats its text and tool card before it goes on.

```bash
npm install @openai/agents@0.25.0 @openai/agents-extensions@0.25.0 ai@7.1.23 @ai-sdk/react@4.0.219 react zod
node repro.mjs
```

No API key needed: the model is scripted, and the page is the class behind `useChat`.

Output:

```text
user (gmSOEUcb0ywz): Add a stair carry to order 1042.
assistant (message-3db3): Order 1042 needs a stair carry. [add_line: approval-responded]
assistant (message-66f1): Order 1042 needs a stair carry. [add_line: output-available] Added.
```

Fixed on `main` by https://github.com/openai/openai-agents-js/pull/3240. The route has to pass the ID of the message it continues:

```js
const last = messages.at(-1);
return createAiSdkUiMessageStreamResponse(stream, {
  messageId: last?.role === 'assistant' ? last.id : undefined,
});
```
