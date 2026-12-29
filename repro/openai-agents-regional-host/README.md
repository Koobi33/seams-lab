# OpenAI Agents SDK: regional OpenAI hosts are treated as third-party endpoints

The Agents SDK recognizes only `api.openai.com` as OpenAI. Projects with [data residency](https://developers.openai.com/api/docs/guides/data-residency) set `base_url` to a regional host such as `https://eu.api.openai.com/v1`, and the same agent then behaves differently.

```sh
uv run --python 3.13 --with openai-agents==0.30.0 repro.py
npm install && node repro.mjs
```

Results are the same on openai-agents 0.30.0 and `main` at 51a36140, and on `@openai/agents` 0.25.0 and `main` at 9624730a:

| | `api.openai.com` | `eu.api.openai.com` |
|---|---|---|
| Chat Completions, `max_tokens=256`, o4-mini (Python and JS) | `max_completion_tokens` is sent, the run completes | `max_tokens` is sent, 400 |
| Chat Completions, the stream closes without `finish_reason` (Python and JS) | `ModelBehaviorError` | the partial text is the final output |
| Chat Completions, gpt-6-sol with a function tool (JS) | `reasoning_effort: "none"` is sent | no `reasoning_effort` |
| Chat Completions, usage of a streamed run (Python) | 100 tokens | 0 tokens |
| Responses, default `prompt_cache_key` (Python) | sent | not sent |
| Responses, `response_id` in a span without sensitive data (Python) | kept | `None` |

No API key is needed and nothing leaves the machine. The mocks follow the documented API rules: 400 for `max_tokens` with o4-mini and, in `repro.py`, usage in a stream only when `stream_options` asks for it.
