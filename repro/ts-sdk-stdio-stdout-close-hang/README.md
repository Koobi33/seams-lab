# MCP TypeScript SDK: pending requests hang when a stdio server closes stdout but keeps running

`StdioClientTransport` calls `onclose` only from the child process `close` event
(`packages/client/src/client/stdio.ts:157-160` on main bb3111f). Node emits `close` after the process has exited
and all its stdio streams are closed. There is no listener for stdout `end`, so when the server closes stdout and
keeps running, the client never learns that no answer can arrive. In-flight requests wait for their timeout
(60 s by default), the transport stays "connected", and every later request waits the full timeout too.

```
npm install
node repro.mjs                  # @modelcontextprotocol/client 2.4.0
MCP_V1=1 node repro.mjs         # @modelcontextprotocol/sdk 1.32.2
TS_SDK_CLIENT=/path/to/typescript-sdk/packages/client node repro.mjs   # local build of main
WAIT_MS=70000 node repro.mjs    # let the default 60 s request timeout fire
```

`server.mjs` is a hand-written stdio MCP server (no SDK). Its only tool, `closeout`, closes fd 1 without answering
and keeps running. `repro.mjs` connects, calls `closeout`, waits `WAIT_MS` (10 s), then reports whether the call
settled, whether `client.onclose` fired, and whether the server process is still alive.

Expected: stdout EOF ends the connection. The pending call rejects with "Connection closed" and `onclose` fires
(the MCP Python SDK does this: its `stdout_reader` closes the read stream at EOF).

Actual, 2 of 2 runs each on @modelcontextprotocol/client 2.4.0, @modelcontextprotocol/sdk 1.32.2 and main bb3111f
(2026-12-07), Node 26.13.1, macOS:

```
[0.2s] connected, server pid 40174
[10.2s] tools/call closeout: no answer after 10 s
[10.2s] onclose called: false; server process alive: true
[12.2s] client.onclose called          <- only from the repro's own client.close()
```

With `WAIT_MS=70000` (2.4.0):

```
[60.2s] tools/call closeout: rejected: Request timed out
[60.2s] onclose called: false; server process alive: true
```

## Fix tried locally

Listening for stdout `end` in `start()` and calling `this.close()` there (stdin end, SIGTERM after 2 s, SIGKILL
after 2 more) makes the same run print, on main bb3111f:

```
[2.2s] client.onclose called
[2.2s] tools/call closeout: rejected: Connection closed
[2.2s] onclose called: true; server process alive: false
```

`packages/client` tests: 48 files, 1120 tests pass with the change. A unit test with a child that runs
`require('fs').closeSync(1); setInterval(() => {}, 1000)` times out without the change and passes with it.

Found by the `stdiotransport` scenario (case `e`: `HANGS (15000 ms)` for mcp-sdk 2.4.0 in the matrix; LangChain,
Mastra, Genkit, mcp-use-ts and the AI SDK hang the same way, Python SDK based clients fail in a few ms).
