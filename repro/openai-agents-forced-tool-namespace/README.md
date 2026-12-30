# OpenAI Agents (Python): a session breaks after a turn that forces a deferred tool

A tool lives in a `tool_namespace` with `defer_loading=True`. A named `tool_choice` cannot target it there, so for one turn the app gives the agent the same tool at the top level. The model's call has no `namespace`. On the next normal turn the SDK sends it back like that, after the `tool_search_output` that loaded the tool, and every turn from then on fails with `400 Missing namespace for function_call`. A public app met this refusal on the live API: https://github.com/alliance-genome/agr_ai_curation/pull/1453. These scripts were run with a scripted model and a local stand-in only.

```bash
uv run --with openai-agents==0.30.0 sent_items.py   # scripted model, prints what the SDK sends, no API key
uv run --with openai-agents==0.30.0 repro.py        # the real API, needs OPENAI_API_KEY
```
