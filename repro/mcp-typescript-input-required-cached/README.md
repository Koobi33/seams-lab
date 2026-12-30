# MCP TypeScript SDK client: a resource asks the user once, the next read gets the old answer

A resource asks "Which month?" (`input_required`) and answers for that month, with `ttlMs: 60000`. `readResource()` stores the answer under the URI alone, so the second read returns the bill for November and the user is not asked.

```
npm i @modelcontextprotocol/client@2.6.0 @modelcontextprotocol/server@2.6.0 zod@4
node repro.mjs
```

No network and no key are needed: client and server talk in one process.

Output with 2.6.0, and the same on `main` at 09a097d (Node 24.24.0):

```
Which month? November
The bill for November
The bill for November
=> the second read did not ask, it got the answer of the first one
```

Expected: the second read asks again and prints the bill for December. With `{ cacheMode: 'bypass' }` on both reads it does.
