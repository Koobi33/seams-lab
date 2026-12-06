# LlamaIndex: MCP resources on later list pages never become tools

```
pip install llama-index-tools-mcp
npm install
python repro.py
```

The server answers `resources/list` and `resources/templates/list` in two pages (`nextCursor: "page2"`); `second_page_resource` and `second_page_template` are only on page 2. `McpToolSpec(..., include_resources=True)` turns resources into tools.

llama-index-tools-mcp 0.7.0 (mcp 2.3.0) and main (abf5e30):

```
tools the agent gets: ['first_page_resource', 'first_page_template']
```

`BasicMCPClient.list_resources` / `list_resource_templates` and `McpToolSpec.fetch_resources` request one page and never pass the cursor. Following `next_cursor` within the same session until it's missing:

```
tools the agent gets: ['first_page_resource', 'second_page_resource', 'first_page_template', 'second_page_template']
```
