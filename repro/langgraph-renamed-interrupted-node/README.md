# LangGraph: a yes to an interrupt is dropped without an error if the node was renamed or removed

A thread waits at `interrupt()`. The next release has another name for that node, or no longer has it. Resuming the thread returns the old state: the node doesn't run, and there is no exception. The docs say that a missing name fails the run.

```
uv run --python 3.13 --with langgraph==1.3.6 repro.py
uv run --python 3.13 --with langgraph==1.3.6 cases.py
uv run --python 3.13 --with langchain==1.7.1 create_agent.py
npm install @langchain/langgraph@1.8.2 @langchain/core && node repro.mjs
```

`repro.py`:

```
()
{'order': 'cake'}
```

`cases.py` tries every way to resume, with the same node as the control. `create_agent.py` shows the same with an approval: the node is named after the middleware, so a subclass of `HumanInTheLoopMiddleware` renames it. The tool never runs, and every later message fails because the tool call has no result:

```
same middleware
  yes: 'The deposit is paid.' | paid [40.0]
  next message: The deposit is paid.
subclass
  yes: '' | paid []
  next message: ValueError: 400: a tool call in the history has no result
no approval any more
  yes: '' | paid []
  next message: ValueError: 400: a tool call in the history has no result
```

Same result on langgraph 1.3.6, on `main` at 5069018 and in LangGraph.js 1.8.2. No API key needed.
