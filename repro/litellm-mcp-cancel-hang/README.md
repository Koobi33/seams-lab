# LiteLLM MCP gateway: a cancelled tools/call stalls the whole session

A client on a stateful Streamable HTTP session sends `notifications/cancelled` for an in-flight `tools/call`
(the MCP TypeScript SDK does this on every `AbortSignal`). The cancelled call never gets a reply, every later
request in that session hangs, and the proxy burns CPU until restart. A fresh session still works.

```
uv venv --python 3.12 .venv && uv pip install --python .venv "litellm[proxy]==1.112.2"
.venv/bin/python repro.py .venv/bin/litellm
```

`repro.py` uses raw HTTP (httpx), so no client SDK is involved. It starts the proxy with `slow_server.py`
(stdlib-only stdio MCP server: `slow` sleeps 3 s, `echo` answers at once) behind it, opens a session, starts
`lab-slow`, sends `notifications/cancelled` for it after 0.8 s, waits 4 s, then calls `lab-echo` on the same
session and on a new one.

Output on litellm 1.112.2 (mcp 2.3.0), 2 of 2 runs; main at 061cdc75fa (2026-12-06) prints the same, 2 of 2:

```
[  5.7s] session 72ab3c14429a45e9ac2db008c02b16dd
[  5.8s] warm-up echo: HTTP 200 {"jsonrpc": "2.0", "id": 2, "result": {"content": [{"text": "warm", "type": "text"}], "isError": false}}
[  6.6s] notifications/cancelled -> HTTP 202 in 0.0s
[ 25.6s] same session, echo: no response in 15s
[ 25.7s] fresh session, echo: HTTP 200 {"jsonrpc": "2.0", "id": 2, "result": {"content": [{"text": "fresh", "type": "text"}], "isError": false}}
[ 25.8s] cancelled slow call: no response in 20s
[ 25.8s] proxy CPU time since start-up: 5.2s
```

The proxy keeps using about 25% of a core after the cancel. An asyncio task dump taken 10 s after the cancel shows
the request handler and the tool task with `cancelling()` at about 750,000: the spin described in
BerriAI/litellm#46657. The cancelled `tools/call` POST holds the per-session lock in
`litellm/proxy/mcp_server/server.py` (`async with session_lock: await _dispatch()`), so the session stays blocked
for as long as that handler spins.

With the fix on branch `fix/mcp-cancel-releases-session-lock`, commit a2f615331e (cancel the tool call through its own AnyIO scope
instead of letting `asyncio.wait_for(gather(...))` re-deliver `Task.cancel` into it), 2 of 2 runs:

```
[  8.9s] session 5d1fd47e322a4f6bafc1a2e435f6e9c6
[  9.1s] warm-up echo: HTTP 200 {"jsonrpc": "2.0", "id": 2, "result": {"content": [{"text": "warm", "type": "text"}], "isError": false}}
[  9.9s] notifications/cancelled -> HTTP 202 in 0.0s
[ 14.0s] same session, echo: HTTP 200 {"jsonrpc": "2.0", "id": 4, "result": {"content": [{"text": "after", "type": "text"}], "isError": false}}
[ 14.0s] fresh session, echo: HTTP 200 {"jsonrpc": "2.0", "id": 2, "result": {"content": [{"text": "fresh", "type": "text"}], "isError": false}}
[ 14.0s] cancelled slow call: HTTP 200 {"jsonrpc": "2.0", "id": 3, "error": {"code": -32800, "message": "Request cancelled"}}
[ 14.0s] proxy CPU time since start-up: 0.3s
```

Found by the `cancelhygiene` scenario (`after late response: pending` for litellm in the matrix).
