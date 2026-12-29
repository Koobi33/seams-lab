# OpenAI Agents SDK for JS: non-ASCII MCP server names turn into `server`

With `includeServerInToolNames`, a server name without ASCII letters or digits becomes `server` in the tool name. If only one of `東京` and `大阪` is connected, its tool is `mcp_server__pay_bill` either way. If both are, the two names differ only by a hash.

```
npm install @openai/agents@0.25.0 zod@4.6.7
node repro.mjs
```

```
both connected: mcp_tokyo__pay_bill (Pays an open bill)
both connected: mcp_osaka__pay_bill (Pays an open bill)
only tokyo: mcp_tokyo__pay_bill (Pays an open bill)
only osaka: mcp_osaka__pay_bill (Pays an open bill)

both connected: mcp_server__pay_bill_8dbb95e3 (Pays an open bill)
both connected: mcp_server__pay_bill_e815776d (Pays an open bill)
only 東京: mcp_server__pay_bill (Pays an open bill)
only 大阪: mcp_server__pay_bill (Pays an open bill)
```
