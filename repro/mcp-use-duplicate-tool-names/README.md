# mcp-use (Python): duplicate tool names across servers, and the missing `use_tool_prefixes`

Two stdio servers, `a` and `b`, both expose `search` (returns "from A" / "from B") plus one unique tool each.
`MCPAgent` gets both servers through one `MCPClient`; the chat model is scripted, so no API key is needed.

```
python -m venv venv && venv/bin/pip install mcp-use==1.7.1
venv/bin/python repro.py          # default MCPAgent
venv/bin/python repro.py --with   # also tries use_tool_prefixes=True (after a fix)
```

## Result: mcp-use 1.7.1 and main a0098f0, two runs each

```
(a) TypeError: MCPAgent.__init__() got an unexpected keyword argument 'use_tool_prefixes'
prefixes=False agent lists: ['search', 'only_a', 'search', 'only_b'] | model bound: ['search', 'only_a', 'only_b']
  call search -> from B
```

The docs (`docs/python/client/multi-server-setup.mdx`, "Tool name conflicts") tell users to pass
`use_tool_prefixes=True`; the option does not exist. Without it the agent lists both `search` tools, the model
is bound to one, every call goes to server `b`, and nothing is logged.
