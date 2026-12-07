# MCP Python SDK 1.x: a request that times out is never cancelled on the server

`repro.py` is a self-contained server and client on the 1.x API, connected in memory. The tool sleeps 3 s, the client calls it with `read_timeout_seconds=1`, then waits 3 s more and the tool reports how it ended.

```
uv venv -p 3.13 .venv
uv pip install -p .venv/bin/python mcp==1.30.0
.venv/bin/python repro.py
```

mcp 1.30.0, and the v1.x branch at 52e64dd (2 of 2 runs each):

```
client: Timed out while waiting for response to ClientRequest. Waited 1.0 seconds.
tool finished after 3.0s
```

The client gives up at 1 s but never sends `notifications/cancelled`, so the tool runs to the end.

With the fix (v1.x + `notifications/cancelled` sent from the timeout branch of `BaseSession.send_request`, skipping `initialize` and resumable requests, as 2.x does), 2 of 2 runs:

```
client: Timed out while waiting for response to ClientRequest. Waited 1.0 seconds.
tool cancelled after 1.0s
```

For contrast, `repro_v2.py` is the same scenario on the 2.x API. mcp 2.3.0, 2 of 2 runs:

```
tool cancelled after 1.0s
client: Timed out after 1s waiting for 'tools/call'
```

2.x sends the cancel since modelcontextprotocol/python-sdk#2838.

Python 3.13.11, macOS.
