# LangChain JS MCP adapters: server-name prefix is ambiguous, listTools() rejects

Server `a` lists a tool `b_c`; server `a_b` lists a tool `c`. With the default
`prefixToolNameWithServerName: true`, both become `a_b_c`, and `listTools()` throws
for every server. The error tells you to turn on the option that is already on.

```
npm install
npm run repro
```

Output on `@langchain/mcp-adapters` 2.0.3 (and on main 2f759e802):

```
listToolsets: { a: [ 'a_b_c' ], a_b: [ 'a_b_c' ] }
MCPClientError: Tool name collision: a tool named "a_b_c" is exposed more than once (a, a_b). Leave "prefixToolNameWithServerName" unset or set it to true to keep tool names unique across servers.
```

Against a local build with the fix (`ADAPTERS=<checkout>/libs/langchain-mcp-adapters/dist/index.js npm run repro`):

```
listToolsets: { a: [ 'a_b_c' ], a_b: [ 'a_b_c' ] }
MCPClientError: Tool name collision: servers "a" and "a_b" both expose a tool named "a_b_c" after the "<server>_" prefix is added, because server names can contain "_". Rename one of the servers, or pick tools from listToolsets() instead.
```

Issue: https://github.com/langchain-ai/langchainjs/issues/12321
