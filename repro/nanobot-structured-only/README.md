# nanobot: a tool result with only structuredContent reaches the model as "(no output)"

`probe.py` connects nanobot's MCP client to `repro-structured/server.ts`, a stdio server whose `weather` tool declares an `outputSchema` and returns `{content: [], structuredContent: {city, tempC}}`, then calls the tool through nanobot's `ToolRegistry`.

```
pip install nanobot-ai==0.5.0
npm install            # in the seams-lab root, for the TS server
python repro/nanobot-structured-only/probe.py
```

nanobot 0.5.0 and main 6d08da4 (2/2 each): `result: '(no output)'`. `MCPToolWrapper.execute` renders only `result.content` (nanobot/agent/tools/mcp.py), so structured-only results are dropped. With a fallback to the JSON of `structuredContent` when `content` is empty: `result: '{"city": "Oslo", "tempC": 7}'`.
