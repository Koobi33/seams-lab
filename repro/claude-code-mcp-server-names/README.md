# Claude Code: two MCP servers end up with one tool name

MCP servers `東京` and `大阪` both end up with the tool `mcp______today_sales`, because every character of the server name outside `A-Za-z0-9_-` becomes `_` in tool names. Claude is offered one tool, both servers are reported as `connected`, and the call goes to whichever connected first.

`shop.mjs` is an MCP server without dependencies. It has one tool, `today_sales`, which returns the number from its command line: 120 for 東京, 340 for 大阪.

```
claude -p "What are today's sales of 大阪?" --mcp-config shops.json --strict-mcp-config --setting-sources "" \
  --tools "" --allowedTools mcp______today_sales --output-format stream-json --verbose | node show.mjs
```

Two runs in a row on Claude Code 2.1.358:

```
servers: 東京 connected, 大阪 connected
tools:   mcp______today_sales
call:    mcp______today_sales
result:  [{"type":"text","text":"120"}]
```

```
servers: 東京 connected, 大阪 connected
tools:   mcp______today_sales
call:    mcp______today_sales
result:  [{"type":"text","text":"340"}]
```

To choose which server gets the call, add `"800"` to the `args` of the other one: it then starts 0.8 s later.

To see both tools, rename the servers in `shops.json` to `tokyo` and `osaka` and pass `--allowedTools mcp__osaka__today_sales`.
