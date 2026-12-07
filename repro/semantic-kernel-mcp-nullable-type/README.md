# Semantic Kernel: an MCP tool with a nullable field (`"type": ["boolean", "null"]`) breaks the whole plugin

```
pip install "semantic-kernel[mcp]"
npm install
python repro.py
```

The server (MCP TS SDK) lists two tools: `ping` with no arguments and `search` with
`exact: { "type": ["boolean", "null"] }`. A type list is valid JSON Schema for a nullable field.
The repro opens `MCPStdioPlugin` and adds it to a `Kernel`.

semantic-kernel 1.47.0 (PyPI latest), and an editable install of main 36dae39 (version string is still 1.47.0),
mcp 1.30.0, Python 3.12. Two runs on each, same output:

```
semantic-kernel 1.47.0 mcp 1.30.0
error: ValidationError 1 validation error for KernelParameterMetadata
root cause: ValidationError 1 validation error for KernelParameterMetadata | type |   Input should be a valid string [type=string_type, input_value=['boolean', 'null'], input_type=list]
```

`kernel.add_plugin` fails in `KernelPlugin.from_object` -> `KernelFunctionFromMethod` -> `KernelParameterMetadata(**param)`,
so none of the server's tools load, `ping` included.

Code: `_get_parameter_dicts_from_mcp_tool` in `python/semantic_kernel/connectors/mcp.py:214` (main 36dae39) passes
`prop_details.get("type")` straight into the parameter dict; `KernelParameterMetadata.type_` is `str | None`.
The full schema is already passed as `schema_data`, so the list could be reduced to the non-null type or left out of `type`.
