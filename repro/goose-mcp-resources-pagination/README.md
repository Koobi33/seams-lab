# goose: MCP resources and prompts on later pages of `resources/list` and `prompts/list` are never listed

```
npm install
GOOSE=/path/to/goose ./repro.sh
```

The server answers `prompts/list` and `resources/list` in two pages (`nextCursor: "page2"`); `second_page_prompt` and `second_page_resource` are only on page 2. `repro.sh` runs goose's hidden `goose mcp-probe` command (an MCP session without an LLM) with `listPrompts` and `listResources` steps. It goes through the same lease calls as the agent's `list_resources` tool and `/prompts`.

goose 1.61.0 and main (fa09753f3), macOS arm64:

```
listPrompts    first_page_prompt
listResources  first_page_resource
```

`list_resources_result_from_extension`, `list_prompts_from_extension` and `ui_resources` in `crates/oi-kit-agent/src/mcp/lease.rs` pass `None` as the cursor and never read `next_cursor`. Tool discovery (`crates/oi-kit-agent/src/mcp/mod.rs`) already loops on it.

Following `next_cursor` until it's empty:

```
listPrompts    first_page_prompt, second_page_prompt
listResources  first_page_resource, second_page_resource
```
