# Genkit: audio, resource_link and embedded resources in an MCP prompt are lost

```
npm install
node repro.mjs
```

The server (MCP TS SDK `McpServer`) has one prompt, `mixed`, with five user messages: text, `audio`,
`resource_link`, an embedded text resource (`lab://notes`) and an embedded blob resource (`lab://pixel`, PNG).
The repro renders it with `mcp.getPrompt(ai, 'mixed').render()`, prints the Genkit parts, then calls the prompt
with a stub model.

@genkit-ai/mcp 1.44.0 (genkit 1.44.0), and the plugin built from main 0153352e8
(`GENKIT_MCP=/path/to/genkit/js/plugins/mcp node repro.mjs` after `pnpm compile` in `js/plugins/mcp`),
Node 26, server @modelcontextprotocol/sdk 1.32.2. Two runs on each, same output:

```
user [{"text":"look at these"}]
user [{}]
user [{}]
user [{"resource":{"uri":"lab://notes"}}]
user [{"resource":{"uri":"lab://pixel"}}]
generate error: NOT_FOUND NOT_FOUND: failed to find matching resource for lab://notes
```

- `audio` and `resource_link` become empty parts `{}`.
- Embedded resources keep only the URI; the text and the blob are dropped.
- `generate()` then treats `{ resource: { uri } }` as a reference to a Genkit-registered resource
  (`js/ai/src/generate/action.ts:1190`), finds none and fails with `NOT_FOUND`, so the prompt can't be used at all.

Code: `fromMcpPart` in `js/plugins/mcp/src/util/message.ts:54-73` (main 0153352e8) handles `text` and `image`,
maps `resource` to `{ resource: { uri } }`, and returns `{}` for everything else. The tool-result converter in
`js/plugins/mcp/src/util/tools.ts:69-106` already handles all of these: `audio` as media, `resource_link` as
`{ resource: { uri } }`, embedded text as text, embedded blob as a media data URL.
