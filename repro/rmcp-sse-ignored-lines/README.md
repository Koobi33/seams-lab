# rmcp over Streamable HTTP: an SSE line the spec allows ends the response, and the call fails

The [SSE spec](https://html.spec.whatwg.org/multipage/server-sent-events.html#event-stream-interpretation) says to ignore
unknown fields and a non-numeric `retry`, to read a line without a colon as a field with an empty value, and to keep the
last value of a repeated field. The `sse-stream` 0.2 decoder in rmcp returns an error for all of these.

```
node server.mjs 4401                                   # each tool answers normally, after one such line
cargo run -- http://127.0.0.1:4401/mcp                 # rmcp client
node client.mjs http://127.0.0.1:4401/mcp              # TypeScript SDK client
npx tsx goose.ts <goose binary> http://127.0.0.1:4401/mcp   # what goose gives its model
```

`Cargo.toml` pins rmcp 3.17.0. For main, point it at a checkout. `npm install` in the repo root first.

## macOS arm64, 2026-12-25, two runs each for rmcp and goose, same result

| Line before the answer | rmcp 3.17.0 and main 19201ed | main + fix | TypeScript SDK 2.6.0 |
|---|---|---|---|
| none, or a comment | ok | ok | ok |
| `foo: bar` | `Transport closed` | ok | ok |
| `ping` | `Transport closed` | ok | ok |
| `data` | `Transport closed` | ok | ok |
| `event` twice | `Transport closed` | ok | ok |
| `id` twice | `Transport closed` | ok | ok |
| `retry` twice | `Transport closed` | ok | ok |
| `retry: 1.5` | `Transport closed` | ok | ok |
| `retry:` | `Transport closed` | ok | ok |

The server runs the tool every time. goose 1.64.0 (`foo: bar` and a repeated `retry` tried) tells the model
`-32603: Transport closed`.
