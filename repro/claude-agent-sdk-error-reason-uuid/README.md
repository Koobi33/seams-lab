# Claude Agent SDK (TypeScript): the error reason is lost when the user message has a uuid

A run that ends with an error `result` makes `query()` throw. The message of that error is the reason from the `result`, unless the user message has a `uuid`: then it is `Claude Code process exited with code 1`.

```sh
npm install
node repro.mjs
```

`@anthropic-ai/claude-agent-sdk` 0.3.358 (Claude Code 2.1.358):

| user message | thrown |
| --- | --- |
| without a `uuid` | `Claude Code returned an error result: Credit balance is too low` |
| with a `uuid` | `Claude Code process exited with code 1` |

No API key is needed: a local server in `repro.mjs` stands in for the Messages API.
