# Pydantic AI: the browser runs a frontend tool for a turn that isn't saved

`VercelAIAdapter` with a `conversation_store` sends `tool-input-available` for an `ExternalToolset` call before it saves the turn. When the save is refused, because another request saved the conversation first, `useChat` has already run the tool in `onToolCall`. The error asks the user to try again, and the tool runs a second time.

```bash
uv run --python 3.13 --with 'pydantic-ai-slim[ui]==2.85.0' repro.py
```

No API key needed: the model is a function, and the store is in memory. `chat-1` gets another turn while the model is working, which stands for a second request.

Output, without the start, delta and finish chunks:

```text
data: {"type":"tool-input-available","toolCallId":"call_1","toolName":"add_line","input":{"item":"stair carry"}}
data: {"type":"tool-output-error","toolCallId":"call_1","errorText":"Tool execution was interrupted by an error."}
data: {"type":"error","errorText":"The conversation was changed by another request while this one ran, so this turn was not saved. Reload the conversation from the server and try again."}
```
