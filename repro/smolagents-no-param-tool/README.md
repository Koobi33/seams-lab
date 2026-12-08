# smolagents MCPClient: a tool without `properties` in inputSchema breaks the whole connection

The MCP spec (2025-11-25, server/tools) lists `{"type": "object", "additionalProperties": false}` (recommended) and
`{"type": "object"}` as valid inputSchema for a tool with no parameters. The official Go SDK emits the first one for
any tool whose input is `struct{}`. smolagents' `MCPClient` raises `KeyError: 'properties'` on such a tool and loads
none of the server's tools. The server process stays up after the exception.

```
pip install "smolagents[mcp]" "mcp<2"
python repro.py
```

Output on smolagents 1.26.0 and main d70f95e (mcpadapt 0.1.20, mcp 1.30.0, Python 3.12):

```
mcp SDK lists: ['get_current_time', 'echo']
mcp SDK calls get_current_time: 2026-12-07T21:27:18.007519
smolagents MCPClient: KeyError: 'properties'
```

Cause: mcpadapt `src/mcpadapt/smolagents_adapter.py:103` reads `input_schema["properties"]` unconditionally
(grll/mcpadapt#78, fix PRs #83 and #86 open, no mcpadapt commit since 2025-10-24).
In the seams-lab `toolmeta` scenario every other client (26) loads these tools.
