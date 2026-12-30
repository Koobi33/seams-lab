# OpenAI Agents JS: a chat in `OpenAIConversationsSession` breaks when the agent uses file search

The session saves the `file_search_call` without its `id`, the Conversations API answers `400 Missing required parameter: 'items[1].id'`, and `run()` throws although the model has answered. Nothing of the turn is saved. Works in 0.9.0, broken since 0.9.1.

```bash
npm install @openai/agents@0.25.0 openai zod
node repro.mjs
```

No API key needed: `fetch` stands in for the API. The refusal is the one in [openai-agents-python#3267](https://github.com/openai/openai-agents-python/issues/3267).
