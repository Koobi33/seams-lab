# Claude Agent SDK: the Postgres `SessionStore` example and `jsonb`

The reference adapter ([postgres_session_store.py](https://github.com/anthropics/claude-agent-sdk-python/blob/v0.2.205/examples/session_stores/postgres_session_store.py)) keeps transcript entries in a `jsonb` column. When a new client resumes a session from the store:

- if a command printed a NUL, that turn and the turns after it are gone,
- the prompt cache misses from the first tool call whose input keys `jsonb` has reordered.

`repro.py` runs the adapter as published, then the same file with `json` instead of `jsonb`. It calls the real API (Haiku, about 10 requests per run).

```
docker run -d -p 5432:5432 -e POSTGRES_PASSWORD=postgres postgres:18-alpine
pip install claude-agent-sdk==0.2.205 asyncpg
curl -O https://raw.githubusercontent.com/anthropics/claude-agent-sdk-python/v0.2.205/examples/session_stores/postgres_session_store.py
export SESSION_STORE_POSTGRES_URL=postgresql://postgres:postgres@localhost:5432/postgres
python repro.py jsonb
python repro.py json
```

`jsonb`:

```
jsonb: a command prints NUL
  new client
  > My name is Olga. Just say ok.
  > Run this command with Bash: find . -type f -print0
[TranscriptMirrorBatcher] flush failed for ...: unsupported Unicode escape sequence
DETAIL:  \u0000 cannot be converted to text.
  > My order number is A-1042. Just say ok.
  new client, resumes from the store
  > What is my order number, and which command did you run for me?
    I don't have an order number for you, and I haven't run any commands. This conversation only contains your name, Olga, and my reply "ok." [...]
jsonb: a tool call whose keys jsonb reorders
  new client
  > Create note.txt with the text start, use Write. Then read orders.txt and tell me the last order number.
  new client, resumes from the store
  > Which city was it delivered to?
    cache: 16772 read, 9719 written
```

`json`:

```
  > What is my order number, and which command did you run for me?
    Your order number is A-1042. I ran `find . -type f -print0`.
  > Which city was it delivered to?
    cache: 26357 read, 134 written
```

Two runs of each, same outcome. Tested with claude-agent-sdk 0.2.205 (CLI 2.1.358), claude-haiku-5-5, PostgreSQL 19.0, Python 3.13.
