# qwen-code: prompts/list and resources/list stop at the first page

`server_stdio.py` is a stdio MCP server (2025 protocol) that returns 5 prompts and 5 resources, 2 per page, and logs every list request to the file given as its first argument.

```
qwen mcp add paging /path/to/python server_stdio.py /tmp/paging.log
qwen -p "hi"        # discovery runs before the auth check
cat /tmp/paging.log
```

qwen-code 0.29.10 and main 4e95c913 (2/2 each): one `prompts/list` and one `resources/list` without a cursor, `nextCursor='2'` ignored, so 2 of 5 prompts and resources are visible. `tools/list` on the same client follows the cursor.
