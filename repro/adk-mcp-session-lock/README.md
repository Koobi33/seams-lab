# Google ADK: users of one McpToolset wait for each other's MCP connections

With `header_provider`, `McpToolset` opens an MCP session per user, one at a time. The script starts a local MCP server that needs 0.3 s per request and measures how long each user waits for an answer: when they all come at once, and when the server does not answer one of them.

```
pip install -r requirements.txt
python repro.py
```

No API key is needed: the model is a stub.
