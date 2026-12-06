# rmcp: client runs a URL-mode elicitation it never declared

Spec 2025-11-25, client/elicitation, Error Handling: "Server sends an `elicitation/create` request with a
mode not declared in client capabilities: `-32602` (Invalid params)". rmcp's `ClientHandler` dispatch
(`crates/rmcp/src/handler/client.rs`) passes every `elicitation/create` to `create_elicitation()`
without looking at the client's declared `ElicitationCapability`, so a client that declared only form
mode (`"elicitation": {}`) gets URL-mode requests in its handler. The 2026-07-28 MRTR path
(`InputRequiredResult.inputRequests`) goes through the same dispatch.

`server.py` is a raw stdio server on 2025-11-25. Inside `tools/call` it sends one URL-mode and one
form-mode `elicitation/create` and returns what the client answered. `src/main.rs` is an rmcp client
that declares form mode only and accepts everything.

```
cargo run -q                     # rmcp 3.12.1 from crates.io
cargo run -q --config 'patch.crates-io.rmcp.path="<rust-sdk checkout>/crates/rmcp"'
```

The `--config patch` run rewrites `Cargo.lock`; a plain `cargo run` puts it back.

## Before: rmcp 3.12.1 and main f58ea55 (two runs each, same output)

```
client declared elicitation={}
url  -> {"action": "accept"}
form -> {"action": "accept"}
url-mode handler calls: 1
```

## After: local branch fix/elicitation-url-mode-capability (two runs, same output)

```
client declared elicitation={}
url  -> {"code": -32602, "message": "client does not support url-mode elicitation requests"}
form -> {"action": "accept"}
url-mode handler calls: 0
```

Only a server that breaks its own MUST NOT ("Servers MUST NOT send elicitation requests with modes
that are not supported by the client") triggers this. rmcp's own `Peer::elicit_url` checks the client's
modes before sending. The TypeScript SDK client does this check (`getSupportedElicitationModes` in
`packages/client/src/client/client.ts`).
