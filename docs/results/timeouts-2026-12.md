# Timeouts and cancellation: 32 MCP clients, December 2026

Two seams-lab scenarios, one row per client. Each client runs with default settings through its public API against the seams-lab MCP server, spawned by the client over stdio.

## hang: a tool that never answers

The server receives `tools/call` for a tool that never returns a result. The harness waits 75 s. "still pending after 75000 ms" means the client's own call had neither resolved nor rejected at that point: an application using the client would still be waiting.

Run 2026-12-19: 17 of 32 clients still pending at 75 s.

| Client | Client version | MCP SDK underneath | Outcome | Run date |
|---|---|---|---|---|
| adk | 2.17.1 | mcp (Python) 2.4.0 | resolved | 2026-12-19 |
| agent-framework | 1.29.0 | mcp (Python) 2.4.0 | resolved | 2026-12-19 |
| agentscope | 2.0.13 | mcp (Python) 2.4.0 | still pending after 75000 ms | 2026-12-19 |
| agno | 3.3.5 | mcp (Python) 2.4.0 | resolved | 2026-12-19 |
| ai-sdk | 2.0.119 | own MCP client (no SDK dependency) | still pending after 75000 ms | 2026-12-19 |
| camel | 0.2.90 | mcp (Python) 1.30.0 | rejected | 2026-12-19 |
| claude-agent-sdk | 0.3.337 | @modelcontextprotocol/sdk 1.32.2 (declared dependency) | still pending after 75000 ms | 2026-12-19 |
| cline | unknown | @modelcontextprotocol/sdk 1.32.2 | rejected | 2026-12-19 |
| crewai | 1.15.54 | mcp (Python) 1.30.0 | still pending after 75000 ms | 2026-12-19 |
| dspy | 3.5.1 | mcp (Python) 2.4.0 | still pending after 75000 ms | 2026-12-19 |
| gemini | 0.74.1 | @modelcontextprotocol/sdk 1.32.2 | still pending after 75000 ms | 2026-12-19 |
| genkit | 1.45.0 | @modelcontextprotocol/sdk 1.32.2 | rejected | 2026-12-19 |
| go-sdk | v1.9.0 | itself | still pending after 75000 ms | 2026-12-19 |
| goose | 1.63.0 | rmcp 3.11.0 | still pending after 75000 ms | 2026-12-19 |
| haystack | 3.1.0 | mcp (Python) 2.4.0 | rejected | 2026-12-19 |
| langchain | 2.0.3 | @modelcontextprotocol/client 2.6.0 | rejected | 2026-12-19 |
| langchain-py | 1.7.0 | mcp (Python) 2.3.0 | still pending after 75000 ms | 2026-12-19 |
| litellm | 1.114.2 | mcp (Python) 2.4.0 | rejected | 2026-12-19 |
| llamaindex | 0.7.0 | mcp (Python) 2.4.0 | rejected | 2026-12-19 |
| mastra | 2.13.2 | @modelcontextprotocol/client 2.4.0 | rejected | 2026-12-19 |
| mcp-sdk | 2.6.0 | itself (@modelcontextprotocol/client 2.6.0) | rejected | 2026-12-19 |
| mcp-use | 1.7.1 | mcp (Python) 1.30.0 | still pending after 75000 ms | 2026-12-19 |
| mcp-use-ts | 2.6.0 | @modelcontextprotocol/client 2.5.0 | rejected | 2026-12-19 |
| openai-agents | 0.28.0 | mcp (Python) 2.4.0 | resolved | 2026-12-19 |
| openai-agents-js | 0.24.0 | @modelcontextprotocol/client 2.6.0 | resolved | 2026-12-19 |
| openhands | 1.73.1 | mcp (Python) 2.4.0 | still pending after 75000 ms | 2026-12-19 |
| praisonai | 1.9.0 | mcp (Python) 1.30.0 | still pending after 75000 ms | 2026-12-19 |
| pydantic-ai | 2.82.0 | mcp (Python) 2.4.0 | still pending after 75000 ms | 2026-12-19 |
| rmcp | 3.16.0 | itself | still pending after 75000 ms | 2026-12-19 |
| semantic-kernel | 1.48.0 | mcp (Python) 1.30.0 | still pending after 75000 ms | 2026-12-19 |
| smolagents | 1.26.1 | mcp (Python) 1.30.0 | still pending after 75000 ms | 2026-12-19 |
| strands | 1.70.0 | mcp (Python) 2.3.0 | still pending after 75000 ms | 2026-12-19 |

## timeoutcancel: the client's own request timeout

The tool runs for 6 s. The client's request timeout is set to 2 s through its public option. The harness records whether the server receives `notifications/cancelled` whose `requestId` matches that `tools/call`, whether the tool stops, and how the call ends (capped at 15 s). Clients with no public per-request timeout below 6 s are reported as "no short timeout" and not graded.

Run 2026-12-14: 7 of 30 graded clients sent no `notifications/cancelled`.

| Client | Client version | MCP SDK underneath | Outcome | Run date |
|---|---|---|---|---|
| adk | 2.16.1 | not recorded | cancel sent; tool stopped after 2 s; call error status at 2688 ms | 2026-12-14 |
| agent-framework | 1.27.0 | not recorded | cancel sent; tool stopped after 3 s; call error status at 2007 ms | 2026-12-14 |
| agentscope | 2.0.13 | not recorded | cancel sent; tool stopped after 2 s; call rejected: MCPError: Request 'tools/call' timed out at 2008 ms | 2026-12-14 |
| agno | 3.3.3 | not recorded | cancel sent; tool stopped after 2 s; call error status at 2009 ms | 2026-12-14 |
| ai-sdk | 2.0.115 | own MCP client (no SDK dependency) | cancel sent; tool stopped after 3 s; call rejected: Request timed out after 2000ms at 2008 ms | 2026-12-14 |
| camel | 0.2.90 | not recorded | no cancel; tool ran to the end; call rejected: McpError: Timed out while waiting for response to ClientRequest. Waited 2.0 seco at 2006 ms | 2026-12-14 |
| claude-agent-sdk | 0.3.337 | not recorded | cancel sent; tool stopped after 3 s; call isError result at 3159 ms | 2026-12-14 |
| cline | unknown | not recorded | no cancel; tool ran to the end; call rejected: MCP request to "lab" (tools/call) timed out after 2s. Increase the "timeout" fie at 2003 ms | 2026-12-14 |
| crewai | 1.15.52 | not recorded | no cancel; tool ran to the end; call rejected: ConnectionError: Operation timed out after 2 seconds at 9017 ms; tool called 3x | 2026-12-14 |
| dspy | 3.5.0 | not recorded | no cancel; tool no finish (process gone); call rejected: KeyError: 'slow_task' at 0 ms | 2026-12-14 |
| gemini | 0.73.0 | not recorded | cancel sent; tool stopped after 2 s; call error status at 2004 ms | 2026-12-14 |
| genkit | 1.45.0 | not recorded | no short timeout | 2026-12-14 |
| go-sdk | v1.9.0 | itself | cancel sent; tool stopped after 2 s; call rejected: context.deadlineExceededError: context deadline exceeded at 2005 ms | 2026-12-14 |
| goose | 1.62.0 | rmcp 3.11.0 | cancel sent; tool stopped after 2 s; call error status at 3619 ms | 2026-12-14 |
| haystack | 3.0.1 | not recorded | cancel sent; tool stopped after 3 s; call rejected: ToolInvocationError: Failed to invoke Tool `slow_task` with parameters {'seconds at 2012 ms | 2026-12-14 |
| langchain | 2.0.3 | not recorded | cancel sent; tool stopped after 2 s; call rejected: TimeoutError: The operation was aborted due to timeout at 2001 ms | 2026-12-14 |
| langchain-py | 1.6.0 | not recorded | cancel sent; tool stopped after 2 s; call error status at 2020 ms | 2026-12-14 |
| litellm | 1.113.4 | not recorded | cancel sent; tool stopped after 2 s; call isError result at 2733 ms | 2026-12-14 |
| llamaindex | 0.7.0 | not recorded | cancel sent; tool stopped after 2 s; call rejected: ExceptionGroup: unhandled errors in a TaskGroup (1 sub-exception) at 2649 ms | 2026-12-14 |
| mastra | 2.13.0 | not recorded | cancel sent; tool stopped after 2 s; call rejected: Request timed out at 2015 ms | 2026-12-14 |
| mcp-sdk | 2.5.0 | not recorded | cancel sent; tool stopped after 2 s; call rejected: Request timed out at 2004 ms | 2026-12-14 |
| mcp-use | 1.7.1 | not recorded | no short timeout | 2026-12-14 |
| mcp-use-ts | 2.5.1 | not recorded | cancel sent; tool stopped after 2 s; call rejected: Request timed out at 2004 ms | 2026-12-14 |
| openai-agents | 0.27.0 | not recorded | cancel sent; tool stopped after 3 s; call error status at 2007 ms | 2026-12-14 |
| openai-agents-js | 0.23.2 | not recorded | cancel sent; tool stopped after 2 s; call error status at 2005 ms | 2026-12-14 |
| openhands | 1.69.0 | not recorded | cancel sent; tool stopped after 2 s; call error status at 2172 ms | 2026-12-14 |
| praisonai | 1.9.0 | not recorded | no cancel; tool ran to the end; call success at 2008 ms | 2026-12-14 |
| pydantic-ai | 2.81.0 | not recorded | cancel sent; tool stopped after 2 s; call rejected: ModelRetry: Request 'tools/call' timed out at 2007 ms | 2026-12-14 |
| rmcp | 3.12.1 | itself | cancel sent; tool stopped after 2 s; call rejected: ServiceError: request timeout after PT2S at 2007 ms | 2026-12-14 |
| semantic-kernel | 1.48.0 | not recorded | no cancel; tool ran to the end; call rejected: McpError: Timed out while waiting for response to ClientRequest. Waited 2.0 seco at 2005 ms | 2026-12-14 |
| smolagents | 1.26.0 | not recorded | no cancel; tool ran to the end; call rejected: McpError: Timed out while waiting for response to ClientRequest. Waited 2.0 seco at 2008 ms | 2026-12-14 |
| strands | 1.69.0 | not recorded | cancel sent; tool stopped after 2 s; call error status at 2014 ms | 2026-12-14 |

## Notes

- Client versions are the ones installed on the run date. The SDK column for the 2026-12-19 run is the MCP SDK version resolved in that client's install; SDK versions were not recorded for the 2026-12-14 run.
- `cline` (`@cline/core`): client version not recorded by the adapter.
- Spec text: draft `basic/patterns/cancellation.mdx`, section Timeouts (requests SHOULD have timeouts; on timeout the sender SHOULD cancel the request and stop waiting); 2025-11-25 `basic/lifecycle.mdx`, section Timeouts.

## Rerun one cell

```
npm install
npm run seams-lab -- run --client mcp-sdk --scenario hang
npm run seams-lab -- run --client mcp-sdk --scenario timeoutcancel
```

Python clients need their Python environment (see the README); `goose` needs a goose binary in `SEAMS_GOOSE`. Each run prints one JSON line with the same `outcome` text as the tables.
