# Gemini CLI: MCP prompts on later pages of `prompts/list` never become slash commands

```
npm install
node repro.mjs
```

The server answers `prompts/list` and `resources/list` in two pages (`nextCursor: "page2"`); `second_page_prompt` and `second_page_resource` are only on page 2.

@google/gemini-cli-core 0.72.0 and main (8ba1fdb29), Node 26:

```
prompts:   [ 'first_page_prompt' ]
resources: [ 'first_page_resource', 'second_page_resource' ]
```

`discoverPrompts()` in `packages/core/src/tools/mcp-client.ts` calls `listPrompts({})` once and drops `nextCursor`. `listResources()` in the same file already loops on the cursor, so resources are complete.

With the prompts loop (`GEMINI_CORE=/path/to/gemini-cli/packages/core/dist/index.js node repro.mjs`):

```
prompts:   [ 'first_page_prompt', 'second_page_prompt' ]
resources: [ 'first_page_resource', 'second_page_resource' ]
```
