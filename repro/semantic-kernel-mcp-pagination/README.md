# Semantic Kernel: MCP tools and prompts on later list pages never become kernel functions

```
pip install semantic-kernel mcp
npm install
python repro.py
```

The server answers `tools/list` and `prompts/list` in two pages (`nextCursor: "page2"`); `second_page_tool` and `second_page_prompt` are only on page 2.

semantic-kernel 1.47.0 (mcp 1.30.0) and main (36dae39):

```
kernel functions: ['first_page_prompt', 'first_page_tool']
```

`MCPPluginBase.load_tools` and `load_prompts` call `session.list_tools()` / `session.list_prompts()` once and never pass the cursor. Following `nextCursor` until it's missing:

```
kernel functions: ['first_page_prompt', 'first_page_tool', 'second_page_prompt', 'second_page_tool']
```
