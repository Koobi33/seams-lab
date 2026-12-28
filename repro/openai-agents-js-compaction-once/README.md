# OpenAI Agents JS: a compaction session compacts only once

`OpenAIResponsesCompactionSession` with default options compacts a chat after turn 10 and never again. Since 0.19.0.

```
npm install
node repro.mjs
```

No API key is needed: the model and `responses.compact` are stubs. To see the behavior before the change, `npm install @openai/agents@0.18.0` and run it again.
