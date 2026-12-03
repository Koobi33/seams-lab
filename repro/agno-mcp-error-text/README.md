# Agno MCPTools: a failed tool call reaches the model as a repr

```
pip install agno mcp
python repro.py
```

Output on agno 3.3.0 (mcp 2.3.0):

```
what the model gets: Error from MCP tool 'charge': [TextContent(type='text', text='card declined: insufficient funds', annotations=None, meta=None)]
```
