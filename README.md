# seams-lab

A fault-injection harness for MCP clients and gateways. It runs the same failure scenarios (cancellation, dropped transport, hung tools, huge responses, restarts, tool errors) against different clients and records what each one does: errors, hangs, silent data loss.

The bugs it finds live at the seams between projects, where each side's own tests pass: an MCP SDK, an agent framework's adapter, a gateway, an eval harness, a model provider.

**[Pick a client and a failure on the site →](https://koobi33.github.io/seams-lab/)** · 11 issues and 9 pull requests across 7 projects, listed below.

## Findings

Reported upstream. Status as of 2026-12-02.

| Project | What breaks | Report | Fix |
|---|---|---|---|
| Vercel AI SDK `@ai-sdk/mcp` | A tool result with `isError: true` reaches the model as a success (Anthropic gets no `is_error`) | [vercel/ai#25585](https://github.com/vercel/ai/issues/25585) | fixed in [PR #25759](https://github.com/vercel/ai/pull/25759), merged (co-author) |
| Vercel AI SDK `@ai-sdk/mcp` (v6) | HTTP tool call hangs forever when the server dies mid-call | [vercel/ai#25586](https://github.com/vercel/ai/issues/25586) | fixed on main, backport requested |
| Vercel AI SDK `@ai-sdk/mcp` | Aborting a tool call never tells the server; over stdio it runs the cancelled work to the end | [vercel/ai#25701](https://github.com/vercel/ai/issues/25701) | [PR #25702](https://github.com/vercel/ai/pull/25702), open |
| Vercel AI SDK `@ai-sdk/mcp` | stdio reads a large message in quadratic time: 80 MB takes 10.3 s | [vercel/ai#25704](https://github.com/vercel/ai/issues/25704) | [PR #25705](https://github.com/vercel/ai/pull/25705), open: 80 MB in 0.24 s |
| Vercel AI SDK `@ai-sdk/mcp` | A hung tool from `mcp.tools()` waits forever; no way to set a timeout | [vercel/ai#25730](https://github.com/vercel/ai/issues/25730) | [PR #25731](https://github.com/vercel/ai/pull/25731), open |
| LangChain JS `@langchain/mcp-adapters` | After a stdio server restart, tools stay bound to the dead client: "Not connected" | [langchainjs#12341](https://github.com/langchain-ai/langchainjs/issues/12341) | [PR #12344](https://github.com/langchain-ai/langchainjs/pull/12344), open |
| LangChain JS `@langchain/mcp-adapters` | A tool result with only `structuredContent` reaches the model empty; the model makes up an answer | [langchainjs#12342](https://github.com/langchain-ai/langchainjs/issues/12342) | [PR #12345](https://github.com/langchain-ai/langchainjs/pull/12345), open |
| goose + MCP Rust SDK (rmcp) | A stdio tool response over 16 MB is dropped silently; the call hangs for the full 5-minute timeout | [goose#13894](https://github.com/aaif-goose/goose/issues/13894), [rust-sdk#1513](https://github.com/modelcontextprotocol/rust-sdk/issues/1513) | [rust-sdk PR #1522](https://github.com/modelcontextprotocol/rust-sdk/pull/1522), open: configurable limit |
| Inspect AI agent bridge | The bridge rejects `item_reference` items that the AI SDK sends after a text + tool call step | [inspect_ai#6809](https://github.com/UKGovernmentBEIS/inspect_ai/issues/6809) | fixed in [#6842](https://github.com/UKGovernmentBEIS/inspect_ai/pull/6842) |
| AG-UI `@ag-ui/langchain` | Peer dependency `zod ^3` blocks install next to `@langchain/core` 1.x, which needs zod 4 | [ag-ui#3497](https://github.com/ag-ui-protocol/ag-ui/issues/3497) | [PR #3505](https://github.com/ag-ui-protocol/ag-ui/pull/3505), open |
| Pydantic Logfire `instrument_mcp` (mcp 1.x) | A failed tool call is traced as a successful span | | [PR #2985](https://github.com/pydantic/logfire/pull/2985), merged |

## Client × scenario

Same MCP server, same scenario, default client settings unless noted.

| Scenario | Vercel AI SDK `@ai-sdk/mcp` | LangChain `@langchain/mcp-adapters` | MCP TS SDK client | goose | agentgateway |
|---|---|---|---|---|---|
| Tool returns `isError: true` | reaches the model as success (#25585) | `ToolMessage` with `status: "error"` | | model sees the error | passed through as `isError` |
| Cancel a tool call | server not told, runs all 5 s (#25701) | server stops (`cancelled after 3s`) | | | cancellation reaches the upstream |
| Hung tool | never returns (70 s+, #25730) | rejects after 60 s | rejects after 60 s (v1 and v2) | rejects at the extension timeout | |
| stdio server exits mid-call | rejects ("Connection closed") | rejects ("Connection closed") | | rejects at once ("Transport closed") | |
| stdio server restarts | | tools stay dead: "Not connected" (#12341) | | extension stays dead: "Transport closed" until a new session | |
| Response over 16 MB on stdio | 80 MB in 10.3 s, quadratic (#25704) | over 10 MB closes the transport (SDK limit) | | hangs 5 min (#13894) | |
| 50 parallel calls | correct | correct | | | correct |
| HTTP session lost (server restart, 404) | session cleared, `onSessionExpired` fires; later calls get 400 until a new client is created (by design) | every call fails "Session not found" (SDK v2, typescript-sdk#3056) | | starts a new session, calls work | |
| 70 s job that reports progress every second | completes (no timeout by default) | rejects after 60 s; no `progressToken` sent | rejects after 60 s; no `progressToken` sent | completes, token sent | |
| Result with a content block type from a newer spec, next to normal text | whole result rejected (`Invalid tools/call result`) | whole result rejected | whole result rejected | model gets an error instead of the text | |
| Server asks the user mid-call (elicitation), client has no handler | refused at once, no hang | refused at once, no hang | refused at once, no hang | refused at once, no hang | |

Empty cells: not run yet.

## Related

[mcp-tollgate](https://github.com/Koobi33/mcp-tollgate) is an MCP gateway that guards an agent against these failure classes in production: duplicate side effects, tool-call loops, changed tool definitions, plus human approval and a trace of every call.

## Layout

- `server/server.ts`: MCP server on `@modelcontextprotocol/server` 2.x, stdio or Streamable HTTP (`--http --port N`). Tools for the scenarios: `fail` (throw, `isError`, bad input), `slow_task` (long call that honours cancellation), `big_output` (response of N MB), `weather_struct_only` and `invoice_status` (`structuredContent` only), `media`, `read_file`, `search_files`. `server/server-v1.ts`: the same on SDK v1 with stateful sessions.
- `agent/`: clients and probes. `seams-probe.ts` (Vercel AI SDK), `langchain-probe.ts` (LangChain), `agw-probe.ts` (through agentgateway), `cancel-probe.ts`, LangGraph agent runs with a real model.
- `probes/`: focused probes: Anthropic `is_error` capture, UI message stream, large stdio responses, hung-tool comparison across clients, goose headless runs.
- `repro-*`: minimal reproductions as filed upstream (adapter restart, `structuredContent`, rmcp oversized line in Rust).
- `eval/`: Inspect AI eval that runs an AI SDK agent through the agent bridge in Docker.
- `agw/config.yaml`: agentgateway in front of the lab servers.

## Quick start

Node.js 22+.

```sh
npm install

# One scenario against one client, result as JSON
npm run seams-lab -- run --client ai-sdk --scenario cancel
#   clients:   ai-sdk, langchain, mcp-sdk, mastra, goose (plays the model for goose run; SEAMS_GOOSE=path), rmcp (Rust: cargo build --release --manifest-path adapters/rmcp-driver/Cargo.toml), pydantic-ai, openai-agents (Python: python3 -m venv .venv-py && .venv-py/bin/pip install "pydantic-ai-slim[mcp]" openai-agents)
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

# Hung tool across clients (MCP TS SDK v2, LangChain)
npx tsx probes/cmp-hang.ts v2           # or: lc
```

Probes that drive a real model read `XAI_API_KEY` (any OpenAI-compatible key works with small changes). The goose probes need the `goose` CLI; the agentgateway probes need an `agentgateway` binary; the Inspect eval needs Docker.

## License

MIT
