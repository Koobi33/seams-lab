# Claude Code: going back past an open deferred tool call leaves the chat one answer behind

A `PreToolUse` hook defers a tool call, so the app shows an approval card. The user doesn't answer it and rewrites an earlier message instead. The app resumes with `resume_session_at` (the message before the call) and sends the new prompt.

```
pip install claude-agent-sdk==0.2.205
python repro.py
```

Claude Code 2.1.358 first sends the model "Continue from where you left off.", which nobody wrote, and returns the answer to that as the first result. `ClaudeSDKClient.receive_response()` stops at the first result, so every answer the app shows belongs to the message before:

```
Back to a message before an open deferred call (the removed turn ended with tool_deferred)
  What is the wifi password?  -> Reply to: Continue from where you left off.
  When is breakfast?          -> Reply to: What is the wifi password?
  Is there a pool?            -> Reply to: When is breakfast?
```

There is no extra turn if the removed part holds no open call, or with `CLAUDE_CODE_DISABLE_DEFERRED_TOOL_RESUME=1`.

No API key is needed: the model is a stub on localhost.
