# Chatbox: Legacy protocol mode registers only the first tools/list page

`test.patch` adds a case to `src/renderer/packages/mcp/controller.test.ts`: a legacy Streamable HTTP server (2025-11-25) returns one tool per page and `nextCursor: 'page-2'` on the first page.

```
git apply test.patch
pnpm install --ignore-scripts
npx vitest run src/renderer/packages/mcp/controller.test.ts -t "every tools/list page"
```

v1.25.0 / main 1120dbe (same commit), 2/2: `expected [ 'first' ] to deeply equal [ 'first', 'second' ]`; only one `tools/list` request is sent. `createLegacyClientAdapter` (packages/chatbox-core/src/mcp/controller.ts) calls `client.listTools()` once and builds tools from that page; the AI SDK client's own `tools()` follows `nextCursor`, but Chatbox does not use it there. Auto mode goes through `@modelcontextprotocol/client`, whose `listTools()` walks all pages.
