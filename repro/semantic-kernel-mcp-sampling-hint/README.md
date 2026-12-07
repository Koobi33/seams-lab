# Semantic Kernel MCP plugin: sampling fails when the model hint is not a service_id

```
pip install "semantic-kernel[mcp]"
python repro.py
```

Output on semantic-kernel 1.47.0 (mcp 1.30.0) and on main 36dae39:

```
hint=(none): ['ok: model=gpt-4o text=hi']
hint=claude-3-sonnet: ['sampling failed: Invalid request parameters']
```

`MCPPluginBase.sampling_callback` passes the first `modelPreferences.hints[].name` to
`kernel.get_service()`, which raises `KernelServiceNotFoundError` when no service has that id. The
`if not service:` fallback to `"default"` after it never runs, and later hints are never tried.
The spec calls hints advisory: "clients make final model selection"
(2025-11-25 client/sampling, Model Preferences). The mcp 1.x session turns the exception into -32602.
