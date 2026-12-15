# pipecat: a structured-only MCP tool result reaches the model as a failure

`MCPClient` builds the tool output from `TextContent` blocks only. A tool result with `content: []` and `structuredContent` gives empty text, and the model is told `Sorry, could not call the MCP tool`.

```
pip install "pipecat-ai[mcp]"
python probe.py server.py
```

`server.py` is a raw stdio MCP server whose one tool returns `{"content": [], "structuredContent": {"temp_c": 21.5, "sky": "clear"}}`.

pipecat 1.18.0 and main d4b8837, mcp 2.3.0 (2/2 each): `MODEL SEES: 'Sorry, could not call the MCP tool'`. With the structured content serialized to text: `MODEL SEES: '{"temp_c": 21.5, "sky": "clear"}'`.
