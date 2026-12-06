# AI SDK: `listResourceTemplates()` can't fetch page 2 of `resources/templates/list`

```
npm install
node repro.mjs
```

The server answers `resources/list` and `resources/templates/list` in two pages (`nextCursor: "page2"`); `second_page_resource` and `second_page_template` are only on page 2.

@ai-sdk/mcp 2.0.110 and main (768cd3ac4d), Node 26:

```
listResources          page 1: [ 'first_page_resource' ] nextCursor: page2
listResources          page 2: [ 'second_page_resource' ]
listResourceTemplates  page 1: [ 'first_page_template' ] nextCursor: page2
listResourceTemplates  page 2: [ 'first_page_template' ]
```

`listResources` and `listPrompts` take `{ params, options }` and send `params.cursor`. `listResourceTemplates` only takes `{ options }` and sends `resources/templates/list` without params, so the cursor is dropped and the server returns page 1 again.

With `params` accepted (`AI_SDK_MCP=/path/to/ai/packages/mcp node repro.mjs`, after `pnpm exec turbo build --filter=@ai-sdk/mcp`):

```
listResourceTemplates  page 1: [ 'first_page_template' ] nextCursor: page2
listResourceTemplates  page 2: [ 'second_page_template' ]
```
