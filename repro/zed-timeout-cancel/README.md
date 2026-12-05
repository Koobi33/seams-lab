# Zed: an MCP request that times out is never cancelled on the server

`timeout_cancel.rs` is a headless check on Zed's `context_server` crate: a stdio MCP server configured with `"timeout": 2`, one call to a 6-second tool, then the server log. Drop it into `crates/context_server/examples/`, add `gpui_platform = { workspace = true, features = ["runtime_shaders"] }` to that crate's dev-dependencies, and run:

```
cargo run -p context_server --example timeout_cancel -- $(which node) ../gemini-mcp-cancel/server.mjs
```

Zed main (36c5ebed):

```
tools/call returned after 2.09s: Some("Context server request timeout")
[server] slow_task started (6s)
[server] slow_task ran all 6s
```

With `notifications/cancelled` sent from the timeout branch of `Client::request_with`:

```
tools/call returned after 2.10s: Some("Context server request timeout")
[server] slow_task started (6s)
[server] got notifications/cancelled
[server] slow_task cancelled after 2.1s
```
