# FastMCP: a transparent tasked call that times out or is cancelled leaves the task running

With `fastmcp_tasks` imported, `Client.call_tool` on a `task=True` tool polls `tasks/get` until the task ends.
If that call times out or the caller cancels it, polling stops but no `tasks/cancel` is sent, so the task runs to
completion on the server. A plain (non-task) tool in the same situation gets `notifications/cancelled` and stops.

`mre.py` is single-file (in-memory transport). `repro.py` + `server.py` do the same over Streamable HTTP and
compare a task tool with a plain tool:

```
pip install "fastmcp==4.2.9" "fastmcp-tasks==4.2.9"
python mre.py
python repro.py timeout slow_task   # server keeps running to FINISHED
python repro.py timeout slow_plain  # server stops at the timeout
python repro.py cancel  slow_task
```

Found 2026-12-12 on fastmcp 4.2.9 and main ee09c36d; pydantic-ai `MCPToolset` (2.81.0) inherits it.
