# OpenAI Agents (Python): manual compaction deletes a message saved by another request

Two requests write into one chat, each opens its own `OpenAIResponsesCompactionSession` over the same store. The second message is saved while the first run is going. The first request then calls `run_compaction({"force": True})` in the default `"auto"` mode, and the second message is gone from the stored chat.

```bash
uv run --with openai-agents==0.30.0 repro.py          # "auto": the message is gone
uv run --with openai-agents==0.30.0 repro.py input    # compaction_mode="input": the message stays
```

No API key needed, the model and `responses.compact` are stand-ins.
