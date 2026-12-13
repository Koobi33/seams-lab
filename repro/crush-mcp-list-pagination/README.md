# crush: tools/list, prompts/list and resources/list stop at the first page

`server_stdio.py` returns 5 tools, 5 prompts and 5 resources, 2 per page, and logs every list request to the file given as its first argument.

crush.json:

```json
{"mcp": {"paging": {"type": "stdio", "command": "python", "args": ["server_stdio.py", "/tmp/paging.log"]}}}
```

`crush run "hi"` (MCP discovery runs even when no provider is configured), then `cat /tmp/paging.log`.

crush v1.0.0 and main 4699531: one `tools/list` and one `prompts/list` without a cursor, `nextCursor='2'` ignored, so 2 of 5 tools and 2 of 5 prompts. `resources/list` is read the same way on demand (`internal/agent/tools/mcp/resources.go`).
