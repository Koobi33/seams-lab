# OpenAI Agents JS: a compaction session compacts only once

`OpenAIResponsesCompactionSession` with default options compacts a chat after turn 10 and never again. Since 0.19.0.

```
npm install
node repro.mjs
```

For a 60-turn chat the script prints when the history was compacted, how many questions each compact request carried, how long the last model request was and how many questions are still stored.

No API key is needed: the model and `responses.compact` are stubs. To see the behavior before the change, `npm install @openai/agents@0.18.0` and run it again.
