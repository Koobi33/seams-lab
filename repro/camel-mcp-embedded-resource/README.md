# CAMEL: the text of an embedded resource in an MCP tool result never reaches the agent

```
pip install camel-ai
npm install
python repro.py
```

`read_doc` returns a text block and an embedded text resource (`type: "resource"`). The script prints the string a `ChatAgent` gets as the tool result.

camel-ai 0.2.90:

```
'FAQ follows'
```

master (bc07a096):

```
"FAQ follows\nReceived content of type 'resource' which is not fully supported yet."
```

`_convert_mcp_content_to_string` checks for `content.type == "embedded_resource"`, but MCP's embedded resource block has `type: "resource"`, so it falls through to the "not fully supported" branch. With the check fixed and the resource text passed through:

```
'FAQ follows\nQ: How do I reset? A: Hold the button for 10 s.'
```
