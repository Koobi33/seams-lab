# OpenAI Agents (Python): the answer to a hosted MCP approval is dropped when the server is gone

A run waits for the user's approval of a hosted MCP call. Before the answer comes, the app renames the server's label, or the user disconnects the server. The run resumes without an error, and the request goes out with the `mcp_approval_request` and no `mcp_approval_response`. With a session, every later message sends it again.

```bash
uv run --with openai-agents==0.30.0 repro.py
```

No API key needed, the model is scripted. The script prints what the SDK sends for the same label, another label and no server.
