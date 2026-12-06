# Cline SDK stdio MCP client: server-to-client requests

`@cline/core` (the Cline SDK) stdio MCP client treats every incoming message with an `id` as a response
to one of its own requests. Requests from the server are never answered, and one whose `id` matches a
pending client request settles that request with `undefined`.

- `ping` from the server gets no reply. The spec says the receiver MUST respond promptly with an empty result.
- `sampling/createMessage` (or `roots/list`, `elicitation/create`) gets no reply either, so the server
  waits until its own timeout instead of getting `-32601`.
- JSON-RPC ids are per sender. If the server picks an id the client is waiting on, the pending
  `tools/call` resolves with `undefined` and the real result that arrives a second later is dropped.

`server.py` (stdlib Python) answers `initialize` and `tools/list`. On `tools/call` id N it sends
`ping` id `"ping-1"` and `sampling/createMessage` id N, waits 1 s, then sends the real result for N.
It logs every client reply to `server.log`.

## Run

```
npm install
node repro.mjs                                                          # @cline/core 0.2.2 from npm
CLINE_CORE=/path/to/cline/sdk/packages/core/dist/index.js node repro.mjs  # a build from source
```

## Before: @cline/core 0.2.2 and cline main fa6a3452b (same output)

```
client: tools/call result = undefined
server: tools/call id=3; sending ping id=ping-1 and sampling/createMessage id=3
```

No reply reaches the server, and the tool result is `undefined`.

## After: fix branch (ping gets `{}`, other methods get -32601, only responses settle pending requests)

```
client: tools/call result = {"content":[{"type":"text","text":"sunny"}]}
server: tools/call id=3; sending ping id=ping-1 and sampling/createMessage id=3
server: client replied {"jsonrpc": "2.0", "id": "ping-1", "result": {}}
server: client replied {"jsonrpc": "2.0", "id": 3, "error": {"code": -32601, "message": "Method not found"}}
```

The seams-lab `serverping` scenario shows the same thing on the ping side:

```
before: in-request: no answer in 5 s; idle: no answer in 5 s; era 2024-11-05
after:  in-request: answered in 1 ms; idle: answered in 3 ms; era 2024-11-05
```

(`SEAMS_CLINE_CORE=<dist/index.js> npm run seams-lab -- run --client cline --scenario serverping`)
