# spec-kit: MCP tool errors fail outputSchema validation in TypeScript SDK 1.x clients

Every `specify mcp` tool publishes an `outputSchema` for its success result. On failure the tool returns `isError: true` with `structuredContent: {"error": {...}}`, which does not match that schema. `@modelcontextprotocol/sdk` 1.x clients validate structured content on error results too, so `callTool` throws `-32602 Structured content does not match the tool's output schema` and the agent never sees the error code or message.

```
npm i @modelcontextprotocol/sdk@1.32.2
node probe.mjs /path/to/specify /path/to/dir   # a dir without .specify/ makes the project tools fail
```

spec-kit 1.5.0 and main 425e9b1, SDK 1.32.2 and 1.29.0 (2/2 each): `specify_version` returns OK; every failing call (`describe_command`/`run_command` with an unknown command, `artifact_list`, `artifact_info`, `workflow_list` outside a project) throws -32602. A Python SDK 2.x client and the TS SDK v2 client skip validation when `isError` is true and see the error.
