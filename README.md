# seams-lab

A fault-injection harness for MCP clients and gateways. It runs the same failure scenarios (cancellation, dropped transport, hung tools, huge responses, restarts, tool errors) against different clients and records what each one does: errors, hangs, silent data loss.

The bugs it finds live at the seams between projects, where each side's own tests pass: an MCP SDK, an agent framework's adapter, a gateway, an eval harness, a model provider.

**[Pick a client and a failure on the site →](https://koobi33.github.io/seams-lab/)** · 31 issues and 18 pull requests across 23 projects, listed below.

## Findings

Reported upstream. Status as of 2026-12-07.

| Project | What breaks | Report | Fix |
|---|---|---|---|
| Vercel AI SDK `@ai-sdk/mcp` | A tool result with `isError: true` reaches the model as a success (Anthropic gets no `is_error`) | [vercel/ai#25585](https://github.com/vercel/ai/issues/25585) | fixed in [PR #25759](https://github.com/vercel/ai/pull/25759), merged (co-author) |
| Vercel AI SDK `@ai-sdk/mcp` (v6) | HTTP tool call hangs forever when the server dies mid-call | [vercel/ai#25586](https://github.com/vercel/ai/issues/25586) | fixed on main, backport requested |
| Vercel AI SDK `@ai-sdk/mcp` | Aborting a tool call never tells the server; over stdio it runs the cancelled work to the end | [vercel/ai#25701](https://github.com/vercel/ai/issues/25701) | [PR #25702](https://github.com/vercel/ai/pull/25702), open |
| Vercel AI SDK `@ai-sdk/mcp` | stdio reads a large message in quadratic time: 80 MB takes 10.3 s | [vercel/ai#25704](https://github.com/vercel/ai/issues/25704) | [PR #25705](https://github.com/vercel/ai/pull/25705), open: 80 MB in 0.24 s |
| Vercel AI SDK `@ai-sdk/mcp` | A hung tool from `mcp.tools()` waits forever; no way to set a timeout | [vercel/ai#25730](https://github.com/vercel/ai/issues/25730) | [PR #25731](https://github.com/vercel/ai/pull/25731), open |
| LangChain JS `@langchain/mcp-adapters` | After a stdio server restart, tools stay bound to the dead client: "Not connected" | [langchainjs#12341](https://github.com/langchain-ai/langchainjs/issues/12341) | [PR #12344](https://github.com/langchain-ai/langchainjs/pull/12344), open |
| LangChain JS `@langchain/mcp-adapters` | A tool result with only `structuredContent` reaches the model empty; the model makes up an answer | [langchainjs#12342](https://github.com/langchain-ai/langchainjs/issues/12342) | [PR #12345](https://github.com/langchain-ai/langchainjs/pull/12345), open |
| goose + MCP Rust SDK (rmcp) | A stdio tool response over 16 MB is dropped silently; the call hangs for the full 5-minute timeout | [goose#13894](https://github.com/aaif-goose/goose/issues/13894), [rust-sdk#1513](https://github.com/modelcontextprotocol/rust-sdk/issues/1513) | fixed in rmcp main: [PR #1522](https://github.com/modelcontextprotocol/rust-sdk/pull/1522) (configurable limit) and [PR #1552](https://github.com/modelcontextprotocol/rust-sdk/pull/1552) (the call fails at once); goose waits for the rmcp 3.13 release. Still hangs on goose 1.62.0 and main f49f860 |
| Inspect AI agent bridge | The bridge rejects `item_reference` items that the AI SDK sends after a text + tool call step | [inspect_ai#6809](https://github.com/UKGovernmentBEIS/inspect_ai/issues/6809) | fixed in [#6842](https://github.com/UKGovernmentBEIS/inspect_ai/pull/6842) |
| AG-UI `@ag-ui/langchain` | Peer dependency `zod ^3` blocks install next to `@langchain/core` 1.x, which needs zod 4 | [ag-ui#3497](https://github.com/ag-ui-protocol/ag-ui/issues/3497) | [PR #3505](https://github.com/ag-ui-protocol/ag-ui/pull/3505), open |
| Pydantic Logfire `instrument_mcp` (mcp 1.x) | A failed tool call is traced as a successful span | | [PR #2985](https://github.com/pydantic/logfire/pull/2985), merged |
| Google ADK `McpToolset` | Never recovers after a Streamable HTTP server restart when the 404 carries a JSON-RPC error | [adk-python#8499](https://github.com/google/adk-python/issues/8499) | [PR #8500](https://github.com/google/adk-python/pull/8500), open |
| CrewAI `MCPClient` | Never starts a new session after a Streamable HTTP server restart | [crewAI#10208](https://github.com/crewAIInc/crewAI/issues/10208) | [PR #10209](https://github.com/crewAIInc/crewAI/pull/10209), open |
| LlamaIndex `tools-mcp` | A tool failure surfaces as a TaskGroup exception group instead of the error | | [PR #24692](https://github.com/run-llama/llama_index/pull/24692), open |
| Semantic Kernel MCP plugin | A tool result with `isError` reaches the model as a normal result | [semantic-kernel#14975](https://github.com/microsoft/semantic-kernel/issues/14975) | [PR #14977](https://github.com/microsoft/semantic-kernel/pull/14977), open |
| Agno `MCPTools` | A failed MCP tool call reaches the model as the repr of its content | [agno#12134](https://github.com/agno-agi/agno/issues/12134) | fix ready |
| Mastra `MCPClient` | Parallel calls after a stdio server exits fail with "Not connected" | [mastra#32356](https://github.com/mastra-ai/mastra/issues/32356) | fixed in [PR #34180](https://github.com/mastra-ai/mastra/pull/34180), merged; our patch and test |
| Mastra `MCPClient` | `enableProgressTracking` doesn't keep a long call alive past the timeout | [mastra#32406](https://github.com/mastra-ai/mastra/issues/32406) | fix ready |
| FastMCP client | Streamable HTTP client is unusable after a call times out at 300 s or more | [fastmcp#7041](https://github.com/PrefectHQ/fastmcp/issues/7041) | |
| OpenAI Agents SDK | On mcp 1.x, `Runner.run` raises CancelledError when the server goes away mid-run | [openai-agents-python#6401](https://github.com/openai/openai-agents-python/issues/6401) | |
| Genkit `@genkit-ai/mcp` | Aborting `generate()` doesn't cancel the MCP tool call, and `generate()` waits for it | [genkit#7481](https://github.com/genkit-ai/genkit/issues/7481) | [PR #7499](https://github.com/genkit-ai/genkit/pull/7499), open |
| Cline SDK `@cline/core` | Abort and timeout never send `notifications/cancelled`; the tool keeps running | [cline#15960](https://github.com/cline/cline/issues/15960) | [PR #15963](https://github.com/cline/cline/pull/15963), open |
| Cline SDK `@cline/core` | One slow tool call blocks every other call to the same server | [cline#15961](https://github.com/cline/cline/issues/15961) | |
| Cline SDK `@cline/core` | After a stdio server exits, every call fails until the session restarts | [cline#15970](https://github.com/cline/cline/issues/15970) | [PR #15971](https://github.com/cline/cline/pull/15971), open |
| n8n agents | A long MCP call that reports progress still times out at 60 s (no `progressToken`) | [n8n#46404](https://github.com/n8n-io/n8n/issues/46404) | community PR open |
| n8n agents | After an MCP server restarts, the agent's tools stay broken until n8n restarts | [n8n#46479](https://github.com/n8n-io/n8n/issues/46479) | [PR #46487](https://github.com/n8n-io/n8n/pull/46487), open |
| CAMEL `MCPClient` | A tool result with `isError` reaches the agent as a successful result | [camel#4590](https://github.com/camel-ai/camel/issues/4590) | fix ready |
| Strands Agents `MCPClient` | `auto_reconnect` doesn't recognize `-32001 Session not found` from TypeScript SDK servers | [harness-sdk#6730](https://github.com/strands-agents/harness-sdk/issues/6730) | fixed in [PR #6770](https://github.com/strands-agents/harness-sdk/pull/6770), merged |
| Codex CLI | An MCP tool result over 8 MiB on stdio closes the transport, and the server stays dead for the rest of the session (regression in 0.173.0) | [codex#65857](https://github.com/openai/codex/issues/65857) | reported (Codex takes no external PRs) |
| Zed | A context server request that times out is never cancelled on the server; the tool keeps running | [zed#67897](https://github.com/zed-industries/zed/issues/67897) | fixed in [PR #67919](https://github.com/zed-industries/zed/pull/67919), merged |
| Semantic Kernel MCP plugin | A `resource_link` in a tool result fails the whole call | [semantic-kernel#14995](https://github.com/microsoft/semantic-kernel/issues/14995) | [PR #14996](https://github.com/microsoft/semantic-kernel/pull/14996), open |
| goose | A `resource_link` in a tool result never reaches the model | [goose#14061](https://github.com/aaif-goose/goose/issues/14061) | fix ready |
| Gemini CLI | Cancelling an MCP tool call never sends `notifications/cancelled`; the server keeps running the tool | [comment in gemini-cli#30427](https://github.com/google-gemini/gemini-cli/issues/30427#issuecomment-7438693208) | fix ready |
| CAMEL `MCPClient` | An embedded resource in a tool result reaches the agent without its text | [camel#4591](https://github.com/camel-ai/camel/issues/4591) | fix ready |
| CAMEL `MCPClient` | Only the first page of a paginated `tools/list` is used; later tools are missing | [camel#4593](https://github.com/camel-ai/camel/issues/4593) | fix ready |
| Cline SDK `@cline/core` | The stdio client never answers server requests (`ping`), and a server request that reuses a pending id settles the tool call with `undefined` | [cline#15990](https://github.com/cline/cline/issues/15990) | [PR #15991](https://github.com/cline/cline/pull/15991), open |
| LiteLLM proxy (MCP gateway) | A client cancel of a stdio tool call on a stateful session hangs every later request in that session | [comment in litellm#46657](https://github.com/BerriAI/litellm/issues/46657#issuecomment-7460247041) | [PR #56678](https://github.com/BerriAI/litellm/pull/56678), open |
| Semantic Kernel MCP plugin | Only the first page of `tools/list` and `prompts/list` becomes kernel functions | [semantic-kernel#15004](https://github.com/microsoft/semantic-kernel/issues/15004) | [PR #15005](https://github.com/microsoft/semantic-kernel/pull/15005), open |
| LlamaIndex `tools-mcp` | `include_resources` only turns the first page of resources and templates into tools | [llama_index#24738](https://github.com/run-llama/llama_index/issues/24738) | [PR #24739](https://github.com/run-llama/llama_index/pull/24739), open |
| Vercel AI SDK `@ai-sdk/mcp` | `listResourceTemplates()` takes no cursor, so later pages of resource templates are unreachable | [vercel/ai#25881](https://github.com/vercel/ai/issues/25881) | [PR #25882](https://github.com/vercel/ai/pull/25882), open |
| Gemini CLI | MCP prompts after the first page of `prompts/list` never become slash commands | [gemini-cli#30657](https://github.com/google-gemini/gemini-cli/issues/30657) | fix ready |
| goose | MCP resources and prompts after the first page are never listed (agent `list_resources`, `/prompts`, `ui://` lookup) | [goose#14075](https://github.com/aaif-goose/goose/issues/14075) | fix ready |
| Pydantic AI `MCPToolset` | On 2026-07-28 servers the cached tool, resource and prompt lists never refresh: the toolset never opens `subscriptions/listen` | [pydantic-ai#16369](https://github.com/pydantic/pydantic-ai/issues/16369) | fix ready |
| goose | A stdio extension that exits mid-session fails every later call until goose restarts | [goose#14012](https://github.com/aaif-goose/goose/issues/14012) | [PR #14093](https://github.com/aaif-goose/goose/pull/14093), open |
| Pydantic AI `MCPToolset` | `log_level=...` sends `logging/setLevel` to servers without the `logging` capability, and the connection fails | [pydantic-ai#16499](https://github.com/pydantic/pydantic-ai/issues/16499) | |
| goose | `read_resource` returns "(empty result)" for binary (blob) MCP resources | [goose#14097](https://github.com/aaif-goose/goose/issues/14097) | fix ready |
| Vercel AI SDK `@ai-sdk/mcp` | `getPrompt` fails when a prompt message contains audio | [vercel/ai#25934](https://github.com/vercel/ai/issues/25934) | |
| Genkit `@genkit-ai/mcp` | MCP prompts drop audio, `resource_link` and embedded resource content | [genkit#7519](https://github.com/genkit-ai/genkit/issues/7519) | |
| MCP TypeScript SDK | The stdio client doesn't notice a server closing stdout; pending requests wait for the timeout (inherited by every client built on it) | [typescript-sdk#3285](https://github.com/modelcontextprotocol/typescript-sdk/issues/3285) | fix ready |
| Vercel AI SDK `@ai-sdk/mcp` | stdio call hangs forever after the server closes stdout; `close()` never ends stdin or sends SIGKILL | [vercel/ai#25946](https://github.com/vercel/ai/issues/25946) | |
| goose | On macOS a stdio extension that ignores stdin EOF keeps running after goose exits (no SIGTERM or SIGKILL) | [goose#14100](https://github.com/aaif-goose/goose/issues/14100) | |
| openui `@openuidev/lang-core` | A tool result with only image, audio or resource content becomes `null`, and text blocks are glued without a separator | [openui#1866](https://github.com/thesysdev/openui/issues/1866) | fix ready |
| smolagents `MCPClient` | One tool with no `properties` in its inputSchema stops every tool on the server from loading (`KeyError`) | [smolagents#3420](https://github.com/huggingface/smolagents/issues/3420) | fix ready |

## Client × scenario

Same MCP server, same scenario, default client settings unless noted.

| Scenario | Vercel AI SDK `@ai-sdk/mcp` | LangChain `@langchain/mcp-adapters` | MCP TS SDK client | goose | agentgateway | Codex CLI (`codex exec`, 0.174.0) | Claude Agent SDK (`query()`, 0.3.337) |
|---|---|---|---|---|---|---|---|
| Tool returns `isError: true` | reaches the model as success (#25585) | `ToolMessage` with `status: "error"` | | model sees the error | passed through as `isError` | model gets the text with no error flag | model sees the error (`is_error`) |
| Cancel a tool call | server not told, runs all 5 s (#25701) | server stops (`cancelled after 3s`) | | | cancellation reaches the upstream | server gets `notifications/cancelled` and stops | `interrupt()` sends `notifications/cancelled`, server stops |
| Stray `notifications/cancelled` and a response to an unknown id | ignored | ignored | ignored | ignored | | | ignored |
| Hung tool | never returns (70 s+, #25730) | rejects after 60 s | rejects after 60 s (v1 and v2) | rejects at the extension timeout | | rejects at `tool_timeout_sec`, sends `notifications/cancelled` | stdio: never returns (no default timeout); HTTP: rejects after 60 s only if response headers have not arrived yet (claude-agent-sdk-typescript#297), and a 2025-era server gets no `notifications/cancelled`; an SSE answer from a 2025-era server never times out |
| stdio server exits mid-call | rejects ("Connection closed") | rejects ("Connection closed") | | rejects at once ("Transport closed") | | rejects at once ("Transport closed") | model gets "Connection closed" as an error |
| stdio server restarts | | tools stay dead: "Not connected" (#12341) | | extension stays dead: "Transport closed" until a new session | | server stays dead: "Transport closed" until a new session (#16899) | recovers on the next call |
| Response over 16 MB on stdio | 80 MB in 10.3 s, quadratic (#25704) | over 10 MB closes the transport (SDK limit) | | hangs 5 min (#13894) | | over 8 MiB closes the transport, regression in 0.173.0 (#65857) | 40 MB in 1.7 s |
| 50 parallel calls | correct | correct | | | correct | | correct |
| HTTP session lost (server restart, 404) | session cleared, `onSessionExpired` fires; later calls get 400 until a new client is created (by design) | every call fails "Session not found" (SDK v2, typescript-sdk#3056) | | starts a new session, calls work | | starts a new session, calls work | starts a new session, calls work |
| 70 s job that reports progress every second | completes (no timeout by default) | rejects after 60 s; no `progressToken` sent | rejects after 60 s; no `progressToken` sent | completes, token sent | | | completes, token sent |
| Result with a content block type from a newer spec, next to normal text (raw server, `server/future_server.mjs`) | result passed through, unknown block included; the text reaches the model | whole result rejected (`Invalid result for tools/call`) | whole result rejected (`Invalid result for tools/call`) | model gets an error instead of the text (`Unexpected response type`) | | whole result rejected ("Unexpected response type") | model gets an error instead of the text (failed schema validation) |
| Unknown server notification, unknown capability keys, extra fields on tools and resource contents, unknown `_meta` key, log message with an unknown level (raw server, `compat-*`) | ignored, calls work | ignored, calls work | ignored, calls work | ignored, tool calls work | | | ignored, calls work |
| Server answers `initialize` with an unsupported protocolVersion (`2099-01-01`; spec: client SHOULD disconnect) | disconnects | disconnects | disconnects | keeps going, tools work | | | disconnects |
| Prompt message with a role from a newer spec (`x_future_role`) | whole prompts/get rejected (`Failed to parse server response`) | | whole result rejected (`Invalid result for prompts/get`) | no prompts API | | | no prompts API |
| Server asks the user mid-call (elicitation), client has no handler | refused at once, no hang | refused at once, no hang | refused at once, no hang | refused at once, no hang | | declined at once (form request and `inputRequired`); an endless `inputRequired` loop stops after 10 rounds | declined at once, no hang |
| Old server: answers `initialize` with 2024-11-05 or 2025-03-26, no `server/discover` | works (probes discover, falls back) | works (probes discover, falls back) | works | works | | | works |
| Server answers `initialize` with a version nobody offered (2099-01-01), with no version, or rejects it (-32602 / -32022) | refuses with a clear error in all three | refuses with a clear error in all three | refuses with a clear error in all three | unknown version: carries on and sends 2099-01-01 in `_meta` and `MCP-Protocol-Version` (rmcp); no version or rejected: extension not loaded | | | refuses with a clear error in all three (server marked failed) |

Empty cells: not run yet.

### `tools/list` in two pages

`paging` is part of the nightly matrix (server/paged_server.mjs; the tool the model needs is only on page 2). 2026-12-11, 32 clients: 23 find it. Missing it: llamaindex 0.7.0, dspy 3.5.0, camel 0.2.90 (camel-ai/camel#4593), mcp-use 1.7.1 (Python), agentscope 2.0.13, smolagents 1.26.0, gemini-cli 0.73.0. Fixed since: adk 2.17.0 (2026-12-17), haystack 3.1.0 (2026-12-18).

### MCP Tasks (SEP-2663)

2026-12-12, Mastra `MCPClient` 2.13.0 with `tasks: true`, FastMCP 4.2.7 task server over HTTP (`npx tsx probes/mastra-tasks.ts <ok|abort|restart|required|fail>`): the task completes; abort stops it on the server; a failed task reaches the caller with its error text; a `required` task tool works; after a server restart the poll fails at once with "Task ... not found". Without `tasks: true` the client sees a clear error for `required` tools (2026-12-05, 20 clients).

### Apps with their own MCP client code

Products that speak MCP through their own transport or wrapper code, not only through an SDK. Checked by reading the client and running the reproduction in [repro/](repro/).

| App | What was checked | Result |
|---|---|---|
| PraisonAI 1.9.0 | tool result with several content blocks, `isError` | only the first block reached the agent; SSE and WS reported `isError` as success (fixed in PraisonAI#7490) |
| Dify | `MCP-Protocol-Version` header after `initialize` | not sent on Streamable HTTP (langgenius/dify#48388) |
| RAGFlow v1.1.0 | `tools/list` with `nextCursor` (5 tools, 2 per page) | 2 of 5 tools on HTTP and SSE (infiniflow/ragflow#23520) |
| AutoGPT (master, dev) | `tools/list` with `nextCursor` | 2 of 5 tools (Significant-Gravitas/AutoGPT#18047) |
| Langflow / lfx 1.14.0 | `tools/list` with `nextCursor` | 2 of 5 tools, stdio and HTTP (langflow-ai/langflow#17015) |
| FastGPT v4.18.1, main | `tools/list` with `nextCursor` | 2 of 5 tools (labring/FastGPT#8930) |
| qwen-code 0.29.10, main | `prompts/list`, `resources/list` with `nextCursor` (2025 protocol) | 2 of 5 prompts, 2 of 5 resources |
| crush v1.0.0, main | `tools/list`, `prompts/list` with `nextCursor` | 2 of 5 tools, 2 of 5 prompts |
| Agent Zero v2.16, main, v3 | `tools/list` with `nextCursor` | 2 of 5 tools (agent0ai/agent-zero#2129) |
| LangBot v4.12.3, master | `tools/list` with `nextCursor` | 2 of 5 tools (langbot-app/LangBot#3682) |
| dspy 3.5.0 | 13 matrix scenarios | follows the Python SDK; nothing app-specific |
| OpenAI Agents JS 0.23.2, Microsoft Agent Framework 1.27.0 | 36 matrix scenarios | match the SDKs they wrap |
| Open WebUI, LocalAI, agno, magpie, FreeHand, rakazo, VS Code, Kilo Code | client code read (pagination, version header, content blocks) | no issues found in these checks |

## Related

[mcp-tollgate](https://github.com/Koobi33/mcp-tollgate) is an MCP gateway that guards an agent against these failure classes in production: duplicate side effects, tool-call loops, changed tool definitions, plus human approval and a trace of every call.

## Layout

- `server/server.ts`: MCP server on `@modelcontextprotocol/server` 2.x, stdio or Streamable HTTP (`--http --port N`). Tools for the scenarios: `fail` (throw, `isError`, bad input), `slow_task` (long call that honours cancellation), `big_output` (response of N MB), `weather_struct_only` and `invoice_status` (`structuredContent` only), `media`, `read_file`, `search_files`. `server/server-v1.ts`: the same on SDK v1 with stateful sessions.
- `agent/`: clients and probes. `seams-probe.ts` (Vercel AI SDK), `langchain-probe.ts` (LangChain), `agw-probe.ts` (through agentgateway), `cancel-probe.ts`, LangGraph agent runs with a real model.
- `probes/`: focused probes: Anthropic `is_error` capture, UI message stream, large stdio responses, hung-tool comparison across clients, goose headless runs.
- `repro-*`: minimal reproductions as filed upstream (adapter restart, `structuredContent`, rmcp oversized line in Rust).
- `eval/`: Inspect AI eval that runs an AI SDK agent through the agent bridge in Docker.
- `agw/config.yaml`: agentgateway in front of the lab servers.
- `docs/conformance/`: client runs of the official [MCP conformance harness](https://github.com/modelcontextprotocol/conformance). `<date>.json` is the data (one record per client, protocol revision, scenario and negotiation mode, with the cause of every non-passing cell and links to evidence); the table in `<date>.md` and the page `index.html` are generated from it. `bin/conformance-report.ts run <previous.json>` reruns every cell (needs `CONFORMANCE_DIR`, a checkout of the harness) and prints new failures, fixed cells and version changes; `check` fails if the Markdown table drifts from the JSON; `html` rebuilds the page.

## Test your own client

If your agent framework or gateway talks MCP, you can run it through the same scenarios in about 30 lines.

- Python client: add an `open_<name>()` to [adapters/py_driver.py](adapters/py_driver.py) that connects to the server it's given and returns `(version, call, close)`. `call(name, args)` returns what your framework hands to the model, not the raw MCP result. Add it to the dispatch dict at the bottom of that file and register it in `CLIENTS` in [bin/seams-lab.ts](bin/seams-lab.ts) with `pyDriver('<name>')`. `open_smolagents` is a short example.
- Any other language: write a small driver process that reads `{"op": "call", "id": 1, "name": ..., "args": ...}` lines on stdin and answers `{"id": 1, "ok": ...}` or `{"id": 1, "error": ...}`, after a first `{"ready": true, "version": ...}` line. The protocol is described at the top of `py_driver.py`; the Rust ([adapters/rmcp-driver](adapters/rmcp-driver)) and Go ([adapters/go-driver](adapters/go-driver)) drivers follow it.

Then:

```sh
npm run seams-lab -- matrix --clients <name> --out mine.jsonl
```

Each JSON line has an `outcome` for one scenario: what the model would see (`success` for an `isError` result is a bug), the error, `unsupported`, or `still pending after 75000 ms` for a hang. The test servers in `server/` show exactly what was sent.

## Quick start

Node.js 22+.

```sh
npm install

# One scenario against one client, result as JSON
npm run seams-lab -- run --client ai-sdk --scenario cancel
#   clients:   ai-sdk, langchain, mcp-sdk, mastra, goose (plays the model for goose run; SEAMS_GOOSE=path), rmcp (Rust: cargo build --release --manifest-path adapters/rmcp-driver/Cargo.toml), pydantic-ai, openai-agents (Python: python3 -m venv .venv-py && .venv-py/bin/pip install "pydantic-ai-slim[mcp]" openai-agents), smolagents (own venv, mcpadapt needs mcp 1.x: python3.12 -m venv .venv-smol && .venv-smol/bin/pip install "smolagents[mcp]" "mcp<2")
#   scenarios: errors, cancel, hang, big, exit, restart, parallel, long, session (HTTP, server drops the session), struct (structuredContent only)
# every client x every scenario, JSON lines out, diff against the previous run
npm run seams-lab -- matrix --out results.jsonl --prev previous.jsonl
npm test

# Vercel AI SDK client, no model needed
npx tsx agent/seams-probe.ts errors      # also: big, parallel, exit, hang
npx tsx agent/cancel-probe.ts

# LangChain adapter
npx tsx agent/langchain-probe.ts cancel  # also: errors, exit, hang, big, parallel

# Over Streamable HTTP
npx tsx server/server.ts --http --port 3333
npx tsx agent/seams-probe.ts errors --http http://127.0.0.1:3333/mcp
# Cancel and ping scenarios over HTTP: --stateful gives 2025-era clients real sessions (2026-07-28 stays per request,
# a closed request stream counts as the cancel); the runner reads the server's event log from the same path
SEAMS_EVENT_LOG=/tmp/ev.log npx tsx server/server.ts --http --stateful --port 3333
SEAMS_TARGET_URL=http://127.0.0.1:3333/mcp SEAMS_EVENT_LOG=/tmp/ev.log npm run seams-lab -- run --client mcp-sdk --scenario timeoutcancel
# SEAMS_JSON_RESPONSE=1 on the --stateful server answers 2025 sessions with plain JSON instead of SSE (probes/claude-http-timeout-cancel.mts)
# Server-to-client scenarios (elicit2, roots, sampling, srvcancel) the same way; the *legacy and *none variants need the
# server started with SEAMS_LEGACY_ONLY=1 (every request goes to the 2025 session path). Requests travel in-request. srvcancel also needs it; srvcancel26 does not.
# logging, completion and ressub the same way, with the server env the scenario sets for stdio (SEAMS_NO_LOGGING,
# SEAMS_COMPLETE, SEAMS_SUBSCRIBE=1|nosub). On 2026-07-28 stray_updated writes into the client's last listen stream.
# resblob (resources/read: PNG and 5 MB blobs, blob without mimeType, text + blob in one read, lab://items/{id}, misses as
# -32602 and -32002) needs SEAMS_RESBLOB=1 on the server; goose needs SEAMS_GOOSE_BUILTIN=extensionmanager for read_resource.
# promptget (prompts/get: arguments with unicode, "" and 64 KB, missing required argument and unknown name as -32602, user/assistant
# order, image + audio, embedded text + blob, resource_link) needs SEAMS_PROMPTGET=1 on the server.
# toolmeta (tools/list edge cases: inputSchema {"type":"object"}, $defs/$ref, anyOf/oneOf, additionalProperties map, ["string","null"],
# enum + default; names with '.', '-' and 128 chars; structuredContent that breaks outputSchema, only, duplicated as text, an array;
# title/annotations/icons/_meta) needs SEAMS_TOOLMETA=1 on the server; adapters expose the model-facing list as extra tools.list.
# httptransport (Streamable HTTP rules, 2025 era) starts its own hand-written server/transport_server.ts: DELETE on close,
# 405 on GET, 202 for notifications and responses, response stream closed or cut after an event id (resume with GET +
# Last-Event-ID, retry respected, or a clean failure), application/json answers, MCP-Protocol-Version and the other header MUSTs
npm run seams-lab -- run --client mcp-sdk --scenario httptransport
# stdiotransport (stdio rules and shutdown, 2025-11-25) starts its own hand-written server/stdio_server.mjs, one per case:
# non-JSON lines on stdout, CRLF, a 2 MiB line, 10 MB of stderr during a call, stdout closed while the server runs on,
# a server that ignores stdin EOF (and SIGTERM): stdin close, SIGTERM, SIGKILL timed from close(), exit 3 mid-call
npm run seams-lab -- run --client mcp-sdk --scenario stdiotransport
# dupname: two stdio servers on one client both expose "search" (SEAMS_DUP=a|b on server/server.ts), wired the way each
# framework documents multi-server setups; records the names the model gets, which server each call hits, warnings, errors
npm run seams-lab -- matrix --scenarios dupname --out dupname.jsonl

# Hung tool across clients (MCP TS SDK v2, LangChain)
npx tsx probes/cmp-hang.ts v2           # or: lc
```

Probes that drive a real model read `XAI_API_KEY` (any OpenAI-compatible key works with small changes). The goose probes need the `goose` CLI; the agentgateway probes need an `agentgateway` binary; the Inspect eval needs Docker.

## License

MIT
