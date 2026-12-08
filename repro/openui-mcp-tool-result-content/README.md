# OpenUI: the Renderer's MCP tool provider drops non-text tool results and glues text blocks

```
npm install
node repro.mjs
```

When an MCP client is passed as `toolProvider`, the Renderer calls `client.callTool()` and runs the result
through `extractToolResult` (`packages/lang-core/src/runtime/renderer/tools.ts`). The server (MCP TS SDK
`McpServer`) has one tool per result shape; all are valid `CallToolResult`s in spec 2025-11-25.

@openuidev/lang-core 1.3.0, and a build of main 8c5d67df8 (`OPENUI_LANG_CORE=/path/to/openui/packages/lang-core
node repro.mjs` after `pnpm build` there), Node 26, @modelcontextprotocol/sdk 1.32.2. Two runs on each, same output:

```
two_text_blocks         [text,text]     -> "line oneline two"
two_json_blocks         [text,text]     -> "{\"id\":1}{\"id\":2}"
image_only              [image]         -> null
audio_only              [audio]         -> null
resource_link_only      [resource_link] -> null
embedded_resource_only  [resource]      -> null
```

- A result with no `text` block becomes `null`. The query manager stores it as a successful result
  (`queryManager.ts:267`, mutations at `:566`), so the Query shows no data and no error.
- Text blocks are joined with `""`, so two blocks run together and two JSON blocks stop being JSON.

Code: `packages/lang-core/src/runtime/mcp.ts:77` (`join("")`) and `:85` (`return null`), main 8c5d67df8.
`@openuidev/server` handles the same shapes differently (`packages/server/src/interpreter/mcp.ts:55-68`): it joins
with `"\n"` and returns the raw `content` array when there is no text.
