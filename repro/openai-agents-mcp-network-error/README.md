# OpenAI Agents SDK (Python): one network error closes a Streamable HTTP MCP server for good

An MCP server restarts and one tool call lands while it is down. With `openai-agents` 0.30.0 every later call on the same `MCPServerStreamableHttp` fails with `Connection closed`, also with `renew_expired_session=True`. `@openai/agents` 0.25.0 recovers on the next call.

```
pip install openai-agents "mcp>=2.3,<3"
python repro.py
python repro.py --renew

npm install @openai/agents@0.25.0 zod
PYTHON=python node repro.mjs
```

No API key is needed, there is no model involved.

## Calls that are still running fail too

`drop.py`: five concurrent calls share one `MCPServerStreamableHttp` and the connection of one of them drops before its reply. With `openai-agents` 0.30.0 and mcp 2.4.1 all five fail, and so does a later call. With `--keep`, which passes `keep_open_on_network_error=True` to mcp, only the dropped call fails.

```
pip install openai-agents "mcp>=2.4,<3"
python drop.py
python drop.py --keep
```
