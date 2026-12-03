# Mastra MCPClient: parallel calls after a stdio server exit fail with "Not connected"

```
npm install
npm run repro
```

Output on `@mastra/mcp` 2.12.0:

```
crash call: MCP_CLIENT_TOOL_CALL_OUTCOME_UNKNOWN
0 rejected Not connected
1 rejected Not connected
2 rejected Not connected
3 rejected Not connected
4 fulfilled
next sequential call: ok
```
