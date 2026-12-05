# Semantic Kernel: a `resource_link` in an MCP tool result fails the whole tool call

```
pip install semantic-kernel mcp
npm install
python repro.py
```

The server's `find_doc` tool returns a text block and a `resource_link` block (MCP 2025-06-18).

semantic-kernel 1.47.0, mcp 1.30.0:

```
call_tool raised: FunctionExecutionException Failed to call tool 'find_doc'. | cause: 2 validation errors for BinaryContent
uri.url
  URL input should be a string or URL [type=url_type, input_value=AnyUrl('file:///docs/faq.md'), input_type=AnyUrl]
```

`_mcp_content_types_to_kernel_content` passes `ResourceLink.uri` (a pydantic `AnyUrl`) to `BinaryContent(uri=...)`, which only accepts `str` or its own `Url`. With `uri=str(mcp_type.uri)`:

```
call_tool returned: ['TextContent', 'BinaryContent']
```
