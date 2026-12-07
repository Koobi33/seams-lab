# AI SDK: `getPrompt` fails when a prompt message contains an audio block

```
npm install
node repro.mjs
```

The server (MCP TS SDK `McpServer`) has three prompts: `text_only`, `with_image` (user message with an image
block) and `with_audio` (a user text message, then an assistant message with an `audio` block). Audio content
in prompt messages is part of MCP since 2025-03-26.

@ai-sdk/mcp 2.0.110, and a build of main 39a0ef6cb4 (`AI_SDK_MCP=/path/to/ai/packages/mcp node repro.mjs` after
`pnpm exec turbo build --filter=@ai-sdk/mcp`), Node 26, server @modelcontextprotocol/sdk 1.32.2. Two runs on each, same output:

```
text_only  ok: user/text
with_image ok: user/image
with_audio error: Failed to parse server response | Invalid input
```

`getPrompt` and `experimental_getPrompt` both throw `MCPClientError`, so the whole prompt is lost.

Code: `packages/mcp/src/tool/types.ts:441-451` (main 39a0ef6cb4). `PromptMessageSchema.content` is a union of
text, image, resource and resource_link. There is no audio schema in that file and no fallback member, so
`messages[1].content` fails the union. Tool results (`CallToolResultWithContentSchema`, same file) have
`UnknownContentSchema` and pass audio through.

## Failing test for `packages/mcp/src/tool/mcp-client.test.ts`

Placed in `describe('MCPClient')` next to `should throw if the server does not support prompts`; it uses the
file's `createMockTransport` / `MockMCPTransport({ promptResults })`. On main 39a0ef6cb4
(`pnpm exec vitest run --config vitest.node.config.js src/tool/mcp-client.test.ts -t "audio message"`):

```
 FAIL  src/tool/mcp-client.test.ts > MCPClient > should get a prompt with an audio message
MCPClientError: Failed to parse server response
```

```ts
  it('should get a prompt with an audio message', async () => {
    createMockTransport.mockImplementation(
      () =>
        new MockMCPTransport({
          promptResults: {
            voice: {
              messages: [
                { role: 'user', content: { type: 'text', text: 'transcribe' } },
                {
                  role: 'assistant',
                  content: { type: 'audio', data: 'UklGRg==', mimeType: 'audio/wav' },
                },
              ],
            },
          },
        }),
    );

    client = await createMCPClient({
      transport: { type: 'sse', url: 'https://example.com/sse' },
    });

    const prompt = await client.getPrompt({ name: 'voice' });

    expect(prompt.messages[1].content).toEqual({
      type: 'audio',
      data: 'UklGRg==',
      mimeType: 'audio/wav',
    });
  });
```
