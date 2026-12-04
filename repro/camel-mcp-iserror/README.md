# CAMEL: an MCP tool result with `isError` reaches the agent as a normal result

```
pip install camel-ai "mcp<2"
python repro.py
```

Output on camel-ai 0.2.90 and master 89b29497 (mcp 1.30.0):

```
returned as a normal result: 'card declined: insufficient funds'
```
