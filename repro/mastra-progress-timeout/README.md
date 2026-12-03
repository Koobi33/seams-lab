# Mastra MCPClient: progress tracking doesn't keep a long tool call alive

```
npm install
npm run repro
```

The tool reports progress every second for 70 seconds (`enableProgressTracking: true`). Output on `@mastra/mcp` 2.12.0:

```
server: cancelled after 60s
failed after 60 s: Request timed out
```
