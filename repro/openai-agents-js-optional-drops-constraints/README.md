# OpenAI Agents JS: one `.optional()` field drops the constraints of every field in a Zod tool schema

The same tool twice. The only difference is `note: z.string().nullable()` or `note: z.string().optional()`.

```
npm install
node repro.mjs
```

`@openai/agents` 0.25.0 and `main` at fb46d9b3 print the same:

```
note: z.string().nullable()
  strict  true
  when    {"type":"string","format":"date-time","pattern":"..."}
  minutes {"type":"integer","minimum":15,"maximum":120}
  guests  {"maxItems":4,"type":"array","items":{"type":"string"}}
  call    An error occurred while running the tool.
note: z.string().optional()
  strict  true
  when    {"type":"string"}
  minutes {"type":"number"}
  guests  {"type":"array","items":{"type":"string"}}
  call    An error occurred while running the tool.
```

`call` is a tool call with a time that has no offset. The first schema forbids it, the second allows it. The Zod check rejects it both times, and the model gets that one line back.

Way out: `.nullable()`, `.nullish()` or `.default()` instead of `.optional()`.

No API key and no network needed.
