# OpenAI Agents JS: `memory({ store })` never saves the finished memory

Two chats, each in a new sandbox, share one memory store. The raw notes reach the store, `MEMORY.md` and `memory_summary.md` stay empty there, so the second chat starts without memory.

```bash
npm install @openai/agents@0.25.0 zod
node repro.mjs         # the second chat has no memory
node repro.mjs copy    # workaround: copy the files to the store after each chat
node live-update.mjs   # the agent edits its memory itself, the store keeps the old version
```

No API key needed, the models are `ScriptedModel`. Needs macOS or Linux for `UnixLocalSandboxClient`.
