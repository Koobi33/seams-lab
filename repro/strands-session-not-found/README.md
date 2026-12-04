# Strands Agents: `auto_reconnect` doesn't reconnect to a TypeScript SDK server after it restarts

```
npm install
pip install strands-agents
python repro.py
```

Output on strands-agents 1.69.0 (mcp 2.3.0, `@modelcontextprotocol/sdk` 1.32.2 server):

```
before restart: ('success', 'call 1')
after restart:  ('error', 'Tool execution failed: Session not found')
next call:      ('error', 'Tool execution failed: Session not found')
```

The server answers the old session id with HTTP 404 and `{"code": -32001, "message": "Session not found"}`. mcp 2.x passes that error to the caller, and Strands counts only `-32600` as a lost session, so the call is never retried on a new session.
