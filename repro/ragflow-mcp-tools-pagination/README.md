# RAGFlow: MCP tools past the first `tools/list` page are dropped

RAGFlow's Go MCP client (`internal/mcp/client`) sends one `tools/list` and ignores `nextCursor`. A server that paginates its tool list shows only its first page in RAGFlow.

`main.go` is a Streamable HTTP server on the official Go SDK with 5 tools and `PageSize: 2`. `fetch_tools_test.go.txt` calls RAGFlow's `FetchTools` against it.

```
go run . &                                  # listens on 127.0.0.1:8767/mcp
cp fetch_tools_test.go.txt <ragflow>/internal/mcp/client/zz_repro_test.go
cd <ragflow> && RAGFLOW_REPRO_URL=http://127.0.0.1:8767/mcp go test ./internal/mcp/client -run TestReproFetchToolsPagination -v
```

RAGFlow v1.1.0 and main (fd3ad51, `internal/mcp/client` identical), 2 of 2 runs:

```
FetchTools returned 2 tools: [tool_1 tool_2]
```

Expected: `FetchTools returned 5 tools: [tool_1 tool_2 tool_3 tool_4 tool_5]`.
