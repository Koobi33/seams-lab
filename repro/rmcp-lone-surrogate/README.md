# rmcp over stdio: a message with half an emoji is dropped, and the call waits for its timeout

JavaScript strings are UTF-16, so `text.slice(0, max)` can end between the two halves of an emoji. `JSON.stringify`
writes the leftover half as `"\ud83d"`. serde_json rejects that escape, and rmcp's stdio transport drops the whole line
at debug level. Nobody answers the request.

```
node server.mjs stdio                    # a TypeScript SDK server; preview_cut returns "Deploy finished \ud83d"
cargo run -- stdio                       # rmcp client against it (also: json, sse)
cargo build && node client.mjs target/debug/server     # TypeScript SDK client against an rmcp server
npx tsx goose.ts <goose binary> 20       # what goose gives its model, extension timeout 20 s
```

`Cargo.toml` pins rmcp 3.17.0. For main, point it at a checkout. `npm install` in the repo root first.

## macOS arm64, 2026-12-25, two runs each, same result

| Direction | 3.17.0 | main 19201ed | main + fix |
|---|---|---|---|
| rmcp client, stdio | no answer after 10 s | no answer after 10 s | `-32700` in under 1 ms |
| rmcp client, HTTP with JSON response | parse error at once | parse error at once | unchanged |
| rmcp client, HTTP with SSE response | `Transport closed` at once | `Transport closed` at once | unchanged |
| rmcp server, stdio, TypeScript SDK client | client times out (10 s) | client times out (10 s) | `-32700` in about 1 ms |

goose 1.64.0 with a 20 s extension timeout (the default is 300 s): the tool runs, then the model gets
`-32603: request timeout after PT20S` after 20.0 s. The next call works.
