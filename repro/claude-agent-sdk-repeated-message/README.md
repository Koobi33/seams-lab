# Claude Agent SDK: a message delivered twice under the same uuid leaves query() hanging

A worker takes a message from a queue, answers it with the Claude Agent SDK and dies before it acknowledges the message. The queue delivers it again. The app gives the SDK the same `uuid` for it, so Claude Code sees that the session has already answered this message and skips it. `query()` never returns when the app has a tool of its own, a hook or a permission callback.

```
pip install claude-agent-sdk==0.2.205
python repro.py

npm install
python model.py node repro.mjs
```

Second delivery, `claude-agent-sdk` 0.2.205 and `@anthropic-ai/claude-agent-sdk` 0.3.358 (Claude Code 2.1.358):

| The app has | `query()` |
| --- | --- |
| nothing else | returns with no result |
| a tool (in-process MCP server) | never returns |
| a hook | never returns |
| `can_use_tool` / `canUseTool` | never returns |

No API key is needed: `model.py` stands in for the Messages API.
