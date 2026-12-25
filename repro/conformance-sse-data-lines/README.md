# MCP conformance: a valid SSE response split over several data lines fails seven server scenarios

In SSE, consecutive `data:` lines of one event are joined with newlines. On the 2026-07-28 wire the conformance harness
(`parseSseLineInto` in `src/connection/stateless.ts`) parses every line on its own as JSON.

```
# in a conformance checkout
(cd examples/servers/typescript && npm ci && PORT=4600 npx tsx everything-server.ts)
node <seams-lab>/repro/conformance-sse-data-lines/proxy.mjs 4601 http://127.0.0.1:4600 split
npx tsx src/index.ts server --url http://127.0.0.1:4601/mcp --spec-version 2026-07-28
```

## main 42652fa, everything-server, macOS arm64, 2026-12-25, two runs, same result

| Framing | main | main + fix |
|---|---|---|
| same | 119 passed | 119 passed |
| split (valid) | 112 passed, 7 failed | 119 passed |
| bare (not SSE) | 119 passed | 112 passed, 7 failed |

The seven: tools-call-simple-text, -image, -audio, -embedded-resource, -mixed-content, -error, -with-progress.
On 2025-11-25 both framings pass 73 of 73: there the harness uses the TypeScript SDK client.

rmcp's conformance server (rust-sdk main 19201ed) behind the same proxy, two runs:

| Framing | main | main + fix |
|---|---|---|
| same | 120 passed, 1 failed | 120 passed, 1 failed |
| split | 44 passed, 58 failed | 120 passed, 1 failed |

The one failure is `dns-rebinding-protection`: the server allows the Origin of its own port, not the proxy's.
