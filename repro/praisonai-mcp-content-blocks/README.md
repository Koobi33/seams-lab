# PraisonAI: only the first MCP content block reaches the agent; SSE ignores isError

`praisonaiagents` hands the agent `result.content[0]` from an MCP tool call, so a tool that returns several blocks loses all but the first. Over SSE (and WebSocket) a result with `isError: true` also comes back as a plain success string.

`server.py` has two tools: `read_files` returns two text blocks, `fail` returns `isError: true` with two text blocks.

```
pip install praisonaiagents mcp
python repro.py        # stdio
python repro.py sse    # SSE on 127.0.0.1:8765
```

praisonaiagents 1.9.0 and main (bdeb2af), 2 of 2 runs:

```
stdio  read_files -> 'a.txt: alpha'    fail -> {'error': 'bad input', 'mcp_error': True}
sse    read_files -> 'a.txt: alpha'    fail -> 'bad input'
```

Expected: `'a.txt: alpha\nb.txt: beta'` and `{'error': 'bad input\nfield: city', 'mcp_error': True}` on both transports.
