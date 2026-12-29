# Pydantic AI: a new message drops a pending tool approval

The history is kept on the server (`AGUIAdapter` with a `conversation_store`) and a tool call waits for approval. If the user sends another message, the run answers it and ends with `success`, and the approval is lost: the server no longer waits for it.

```
uv run repro.py
```

```
Delete old.log
    RUN_FINISHED interrupt
    waiting for approval: ['call-1']
What day is it?
    RUN_FINISHED success
    waiting for approval: []
approve call-1
    RUN_ERROR The request answers 1 tool call(s) that the stored conversation is not waiting on: 'call-1'. ...
    waiting for approval: []
```

No API key needed: the model is a local function. Tested with `pydantic-ai-slim` 2.85.0 on Python 3.13, same result on main at 57814cd77.

## With the official client

`@ag-ui/client` refuses to send the message as long as the page knows about the open approval. After a reload it doesn't, so the message goes out.

```
uv run server.py                                     # in one terminal
npm install @ag-ui/client@1.0.9 && node page.mjs     # in another
```

```
Delete old.log
    RUN_FINISHED interrupt
    server: {"waiting":["call-1"],"deleted":[]}
What day is it? (same page)
    not sent: Thread has 1 pending interrupt(s) not addressed by resume: int-call-1
    server: {"waiting":["call-1"],"deleted":[]}
What day is it? (after a reload)
    RUN_FINISHED success
    server: {"waiting":[],"deleted":[]}
approve call-1
    RUN_ERROR The request answers 1 tool call(s) that the stored conversation is not waiting on: 'call-1'. ...
    server: {"waiting":[],"deleted":[]}
```
